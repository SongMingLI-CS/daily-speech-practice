import { transcriptionConfig } from "@/lib/transcription-config";
import { randomUUID } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { after, NextRequest } from "next/server";
import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import {
  audioUploads as a,
  exercises,
  userProgress as p,
  userSettings,
  type Upload,
} from "@/db/schema";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";
import { reserveUpload } from "@/lib/upload-quota";
import { enqueue, lockUser } from "@/lib/audio-cleanup";
import { acceptingUploads, decoderAvailable } from "@/lib/recording-inspection";
import { audioBackend } from "@/lib/audio-store";
import { runIfDue } from "@/lib/assessment-runner";
import { resolveTimeZone, formatDateKey } from "@/lib/date";
import {
  extensionFor,
  mediaType,
  UPLOAD_EXPIRES_IN_SECONDS,
  uploadCompleteSchema,
  uploadRequestSchema,
} from "@/lib/upload-validation";

export const maxDuration = 300;
const expired = () => apiError("UPLOAD_EXPIRED", "本次授权已过期，请用本地录音重新提交", 410);
const conflict = () => apiError("REVISION_CHANGED", "练习已有更新，请刷新后再提交", 409);
const invisible = () => apiError("UPLOAD_NOT_FOUND", "找不到这次上传", 404);
function authorization(row: Upload) {
  return apiSuccess(
    {
      uploadId: row.id,
      state: row.state,
      expiresAt: row.expiresAt.toISOString(),
      confirmed: !!row.submittedAt,
    },
    "录音授权已创建",
  );
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("upload", user.id, "授权请求过于频繁，请稍后再试");
  if (limited) return limited;
  const parsed = uploadRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("INVALID_UPLOAD", "录音参数无效，请刷新页面", 400);
  const { exerciseId, requestId, contentType, sizeBytes, revision } = parsed.data;
  const mime = mediaType(contentType)!;
  // A confirmed receipt is still readable when new uploads are paused.
  const backend = audioBackend();
  const paused = !acceptingUploads();
  const hasProvider = !!transcriptionConfig();
  const decoder = !!(backend && !paused && hasProvider && (await decoderAvailable()));
  return db.transaction(async (tx) => {
    if (!(await lockUser(tx, user))) return apiError("UNAUTHORIZED", "请重新登录", 401);
    const [old] = await tx
      .select()
      .from(a)
      .where(and(eq(a.userId, user.id), eq(a.requestId, requestId)));
    if (old) {
      if (
        old.exerciseId !== exerciseId ||
        old.mediaType !== mime ||
        old.declaredBytes !== sizeBytes ||
        old.expectedRevision !== revision
      )
        return conflict();
      if (old.submittedAt) return authorization(old);
    }
    if (paused) return apiError("ASSESSMENT_PAUSED", "云端录音暂不可用，请先存到本机", 503);
    if (!backend) return apiError("STORAGE_OFFLINE", "尚未配置持久录音存储，录音可保存在本机", 503);
    if (!hasProvider) return apiError("TRANSCRIPTION_OFFLINE", "转写服务尚未配置，可先保存到本机", 503);
    if (!decoder) return apiError("DECODER_BUSY", "录音校验暂不可用，请先存到本机", 503);
    if (old) {
      const [live] = await tx
        .select({ id: a.id })
        .from(a)
        .where(and(eq(a.id, old.id), gt(a.expiresAt, sql`clock_timestamp()`)));
      if (!live || old.state === "retired") return expired();
      return authorization(old);
    }
    const [item] = await tx
      .select({ id: exercises.id })
      .from(exercises)
      .where(eq(exercises.id, exerciseId));
    if (!item) return apiError("NOT_FOUND", "找不到这篇练习", 404);
    const [progress] = await tx
      .select({ revision: p.revision })
      .from(p)
      .where(and(eq(p.userId, user.id), eq(p.exerciseId, exerciseId)));
    if ((progress?.revision ?? 0) !== revision) return conflict();
    const wait = await reserveUpload(tx, user.id);
    if (wait > 0)
      return apiError(
        "UPLOAD_QUOTA",
        "一小时内最多授权 20 份新录音。请先保存到本机，稍后再提交。",
        429,
        { "Retry-After": String(wait) },
      );
    const key = `audio/${user.id}/${exerciseId}/${randomUUID()}.${extensionFor(mime)}`;
    const [row] = await tx
      .insert(a)
      .values({
        userId: user.id,
        exerciseId,
        requestId,
        expectedRevision: revision,
        backend,
        objectKey: key,
        mediaType: mime,
        declaredBytes: sizeBytes,
        expiresAt: sql`now() + ${UPLOAD_EXPIRES_IN_SECONDS} * interval '1 second'`,
      })
      .returning();
    return authorization(row);
  });
}

export async function PATCH(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("confirm", user.id, "确认请求过于频繁，请稍后再试");
  if (limited) return limited;
  const parsed = uploadCompleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("INVALID_UPLOAD", "请使用新版客户端确认录音", 400);
  const { uploadId, exerciseId, durationMs } = parsed.data;
  const result = await db.transaction(async (tx) => {
    if (!(await lockUser(tx, user))) return invisible();
    const [row] = await tx
      .select()
      .from(a)
      .where(and(eq(a.id, uploadId), eq(a.userId, user.id), eq(a.exerciseId, exerciseId)))
      .for("update");
    if (!row) return invisible();
    if (row.submittedAt) {
      if (row.durationMs !== durationMs) return conflict();
      return apiSuccess(
        { attemptId: row.id, state: row.state, revision: row.expectedRevision + 1 },
        "已确认这份录音",
      );
    }
    if (row.state === "retired") return expired();
    if (!acceptingUploads())
      return apiError("ASSESSMENT_PAUSED", "云端录音暂不可用，请先存到本机", 503);
    if (row.state === "uploaded" && !row.decodedDurationMs) return expired();
    if (row.state !== "uploaded" || !row.digest) return apiError("NOT_READY", "请先上传录音", 409);
    const [progress] = await tx
      .select()
      .from(p)
      .where(and(eq(p.userId, user.id), eq(p.exerciseId, exerciseId)))
      .for("update");
    if ((progress?.revision ?? 0) !== row.expectedRevision) return conflict();
    let superseded: Upload | undefined;
    if (progress?.activeUploadId && progress.activeUploadId !== progress.effectiveUploadId) {
      const [old] = await tx.select().from(a).where(eq(a.id, progress.activeUploadId)).for("update");
      if (old && ["processing", "pending"].includes(old.state))
        return apiError("BUSY", "上一份录音仍在处理，请稍候", 409);
      if (old?.state === "failed") superseded = old;
    }
    const [settings] = await tx
      .select({ zone: userSettings.timeZone })
      .from(userSettings)
      .where(eq(userSettings.userId, user.id));
    const zone = resolveTimeZone(settings?.zone);
    const [{ now }] = await tx
      .select({ now: sql<string>`clock_timestamp()` })
      .from(a)
      .where(eq(a.id, row.id));
    const at = new Date(now);
    const [submitted] = await tx
      .update(a)
      .set({
        state: "pending",
        durationMs,
        submittedAt: at,
        submittedZone: zone,
        practiceDay: formatDateKey(at, zone),
        nextRunAt: at,
      })
      .where(and(eq(a.id, row.id), gt(a.expiresAt, sql`clock_timestamp()`)))
      .returning({ id: a.id });
    if (!submitted) return expired();
    // No old attempt is touched until the new confirmation has passed every guard.
    if (superseded) {
      await tx.update(a).set({ state: "retired" }).where(eq(a.id, superseded.id));
      await enqueue(tx, [superseded], "superseded");
    }
    const revision = row.expectedRevision + 1;
    await tx
      .insert(p)
      .values({ userId: user.id, exerciseId, activeUploadId: row.id, revision })
      .onConflictDoUpdate({
        target: [p.userId, p.exerciseId],
        set: {
          activeUploadId: row.id,
          revision,
          status: progress?.status === "completed" ? "completed" : "pending",
          lastError: null,
        },
      });
    return apiSuccess(
      { attemptId: row.id, state: "pending", revision },
      "已提交，离开页面后仍会处理",
      202,
    );
  });
  if (result.status === 202)
    after(async () => {
      await runIfDue(uploadId);
    });
  return result;
}
