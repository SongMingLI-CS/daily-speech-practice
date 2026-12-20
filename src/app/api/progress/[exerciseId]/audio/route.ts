import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { userProgress as p, audioUploads as a } from "@/db/schema";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError } from "@/lib/api-response";
import { loadAudioObject } from "@/lib/audio-store";
import { ownedKey } from "@/lib/upload-validation";

export async function GET(request: NextRequest, context: { params: Promise<{ exerciseId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("audio", user.id, "播放请求过于频繁，请稍后再试");
  if (limited) return limited;
  const exerciseId = Number((await context.params).exerciseId);
  if (!Number.isSafeInteger(exerciseId) || exerciseId > 2147483647 || exerciseId < 1)
    return apiError("INVALID_ID", "练习编号无效", 400);
  const [row] = await db
    .select({ key: p.audioKey, effective: p.effectiveUploadId, upload: a })
    .from(p)
    .leftJoin(
      a,
      and(
        eq(p.effectiveUploadId, a.id),
        eq(a.userId, p.userId),
        eq(a.exerciseId, p.exerciseId),
        eq(a.state, "completed"),
      ),
    )
    .where(and(eq(p.userId, user.id), eq(p.exerciseId, exerciseId), eq(p.status, "completed")));
  const expected = request.nextUrl.searchParams.get("take");
  if (expected && expected !== row?.effective)
    return apiError("AUDIO_CHANGED", "录音已更新，请刷新后回听", 409);
  if (
    !row?.key ||
    !ownedKey(row.key, user.id, exerciseId) ||
    (row.effective && row.upload?.objectKey !== row.key)
  ) {
    return apiError("AUDIO_NOT_FOUND", "没有可用的录音", 404);
  }
  try {
    const { bytes, contentType } = await loadAudioObject(
      row.upload ?? { objectKey: row.key, backend: "legacy" },
    );
    const length = bytes.length;
    const headers = new Headers({
      "Content-Type": contentType,
      "Cache-Control": "private, no-store",
      "Accept-Ranges": "bytes",
    });
    let lo = 0,
      hi = length - 1;
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match?.[1]) {
        lo = Number(match[1]);
        if (match[2]) hi = Math.min(hi, Number(match[2]));
      } else if (match?.[2]) lo = Math.max(0, length - Number(match[2]));
      else lo = length;
      if (lo > hi)
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${length}` },
        });
      headers.set("Content-Range", `bytes ${lo}-${hi}/${length}`);
    }
    headers.set("Content-Length", String(hi - lo + 1));
    return new NextResponse(Buffer.from(bytes.subarray(lo, hi + 1)), {
      headers,
      status: range ? 206 : 200,
    });
  } catch {
    return apiError("PLAYBACK_FAILED", "录音暂时无法播放", 503);
  }
}
