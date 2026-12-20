import { z } from "zod";
import { mediaType } from "./audio-format";

export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
export const UPLOAD_EXPIRES_IN_SECONDS = 300;
export const MAX_DURATION_MS = 180_000;
export { mediaType, matchesContainer, ALLOWED_CONTENT_TYPES, type AudioMime } from "./audio-format";

export const uploadRequestSchema = z
  .object({
    exerciseId: z.number().int().positive().max(2147483647),
    contentType: z
      .string()
      .max(120)
      .refine((v) => mediaType(v) !== null, "不支持的录音格式"),
    sizeBytes: z.number().int().min(16).max(MAX_AUDIO_BYTES, "录音文件不能超过 20MB"),
    requestId: z.uuid(),
    revision: z.number().int().nonnegative().max(2147483646),
  })
  .strict();

export const uploadCompleteSchema = z
  .object({
    exerciseId: z.number().int().positive().max(2147483647),
    uploadId: z.uuid(),
    durationMs: z.number().int().min(1_000).max(MAX_DURATION_MS),
  })
  .strict();

export function extensionFor(contentType: string): string {
  switch (mediaType(contentType)) {
    case "audio/ogg":
      return "ogg";
    case "audio/mp4":
      return "m4a";
    case "audio/webm":
      return "webm";
    default:
      throw new Error("INVALID_FORMAT");
  }
}

const KEY =
  /^audio\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([1-9]\d{0,9})\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webm|ogg|m4a)$/;
export function ownedKey(key: string, userId?: string, exerciseId?: number) {
  const match = KEY.exec(key);
  return (
    !!match &&
    (!userId || match[1] === userId) &&
    (exerciseId === undefined || match[2] === String(exerciseId))
  );
}

export async function readExactBody(req: Request, length: number) {
  if (!Number.isSafeInteger(length) || length < 1 || length > MAX_AUDIO_BYTES || !req.body) return null;
  const declared = req.headers.get("content-length");
  if (declared && Number(declared) !== length) return null;
  const reader = req.body.getReader(),
    out = new Uint8Array(length);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return offset === length ? out : null;
      if (offset + value.byteLength > length) {
        await reader.cancel();
        return null;
      }
      out.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}
