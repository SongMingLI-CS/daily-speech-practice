import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { audioUploads as a } from "@/db/schema";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";
import { acceptingUploads, decodeDuration } from "@/lib/recording-inspection";
import { enqueue } from "@/lib/audio-cleanup";
import { digestOf, loadAudioObject, saveAudioObject } from "@/lib/audio-store";
import { matchesContainer, mediaType, readExactBody } from "@/lib/upload-validation";

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("uploadBody", user.id, "上传请求过于频繁，请稍后再试");
  if (limited) return limited;
  if (!acceptingUploads()) return apiError("ASSESSMENT_PAUSED", "云端录音暂不可用，请先存到本机", 503);
  const id = z.uuid().safeParse(request.headers.get("x-upload-id"));
  if (!id.success) return apiError("INVALID_ID", "无效的上传编号", 400);
  const where = and(eq(a.id, id.data), eq(a.userId, user.id));
  const [row] = await db.select().from(a).where(where);
  if (!row) return apiError("UPLOAD_NOT_FOUND", "找不到上传授权", 404);
  const fresh = and(where, gt(a.expiresAt, sql`clock_timestamp()`));
  if (row.state === "retired" || !(await db.select({ id: a.id }).from(a).where(fresh)).length)
    return apiError("UPLOAD_EXPIRED", "上传授权已过期", 410);
  if (row.mediaType !== mediaType(request.headers.get("content-type") || ""))
    return apiError("INVALID_TYPE", "录音格式与授权不一致", 415);
  const bytes = await readExactBody(request, row.declaredBytes).catch(() => null);
  if (!bytes || !matchesContainer(bytes, row.mediaType))
    return apiError("INVALID_AUDIO", "录音大小或文件格式不正确", 400);
  const digest = digestOf(bytes);
  const done = () => apiSuccess({ uploadId: id.data }, "录音已上传");
  const conflict = () => apiError("BODY_CONFLICT", "这次上传已有其他内容，请重新提交", 409);
  if (row.digest && row.digest !== digest) return conflict();
  if (row.submittedAt || row.state === "uploaded") return done();
  let decodedDurationMs = row.decodedDurationMs;
  if (!decodedDurationMs) {
    try {
      decodedDurationMs = await decodeDuration(bytes, row.mediaType);
    } catch (err) {
      if (err instanceof Error && err.message === "INVALID_AUDIO")
        return apiError("INVALID_AUDIO", "录音不能解码或时长不在 1 秒至 3 分钟内，请重新录制", 400);
      return apiError("DECODER_BUSY", "录音校验暂不可用，请稍后重试", 503);
    }
  }
  const [owner] = await db
    .update(a)
    .set({ state: "writing", digest, decodedDurationMs })
    .where(and(fresh, eq(a.state, "issued"), or(isNull(a.digest), eq(a.digest, digest))))
    .returning();
  try {
    // With an immutable object key, a previous writer may have died either
    // before or after creation. A second writer never overwrites the object.
    const writer =
      owner ??
      (
        await db
          .select()
          .from(a)
          .where(and(fresh, eq(a.digest, digest)))
      )[0];
    if (!writer || writer.state === "retired") return conflict();
    if (writer.submittedAt || writer.state === "uploaded") return done();
    if (writer.state !== "writing") return conflict();
    try {
      await saveAudioObject(writer, bytes);
    } catch {
      // Includes ambiguous timeouts and create-if-absent conflicts. A
      // matching byte count and digest are necessary before adoption.
      await loadAudioObject(writer);
    }
    const [saved] = await db
      .update(a)
      .set({ state: "uploaded", decodedDurationMs })
      .where(and(fresh, eq(a.state, "writing"), eq(a.digest, digest)))
      .returning({ id: a.id });
    if (!saved) {
      const [current] = await db.select().from(a).where(where);
      if (current && (current.state === "uploaded" || current.submittedAt)) return done();
      if (!current || current.state === "retired")
        await db.transaction((tx) => enqueue(tx, [row], "late-body"));
      return apiError("UPLOAD_EXPIRED", "上传已失效，请重新授权", 410);
    }
    return done();
  } catch {
    if (owner) {
      // Lost responses are safe: retries can never overwrite an existing object.
      await db
        .update(a)
        .set({ state: "issued" })
        .where(and(where, eq(a.state, "writing"), eq(a.digest, digest)));
    }
    return apiError("UPLOAD_FAILED", "录音未确认，请保留本地副本并重试", 503);
  }
}
