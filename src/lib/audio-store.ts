import "server-only";

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import type { Backend, Upload } from "@/db/schema";
import { isR2Configured } from "@/lib/audio-storage-config";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import { matchesContainer, MAX_AUDIO_BYTES, mediaType, ownedKey } from "@/lib/upload-validation";

const ROOT = path.resolve(process.cwd(), "data", "audio");
export const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function audioBackend(): Exclude<Backend, "legacy"> | null {
  if (isR2Configured()) return "r2";
  if (process.env.NODE_ENV === "production" && process.env.AUDIO_LOCAL_PERSISTENT !== "1") return null;
  return "local";
}

type Stored = Pick<Upload, "objectKey" | "backend">;
function resolveBackend({ objectKey, backend }: Stored) {
  if (!ownedKey(objectKey)) throw new Error("INVALID_KEY");
  const store = backend === "legacy" ? audioBackend() : backend;
  if (
    !store ||
    (store === "r2" && !isR2Configured()) ||
    (store === "local" &&
      process.env.NODE_ENV === "production" &&
      process.env.AUDIO_LOCAL_PERSISTENT !== "1")
  ) {
    throw new Error("STORAGE_OFFLINE");
  }
  return store;
}

async function localPath(key: string, create = false) {
  const dest = path.resolve(ROOT, key);
  if (!dest.startsWith(ROOT + path.sep)) throw new Error("INVALID_KEY");
  if (create) await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
  const [base, parent] = await Promise.all([fs.realpath(ROOT), fs.realpath(path.dirname(dest))]);
  if (!parent.startsWith(base + path.sep)) throw new Error("INVALID_KEY");
  return dest;
}

export async function saveAudioObject(row: Upload, bytes: Uint8Array) {
  if (resolveBackend(row) === "r2") {
    await getR2Client().send(
      new PutObjectCommand({
        Bucket: getR2BucketName(),
        Key: row.objectKey,
        Body: Buffer.from(bytes),
        ContentType: row.mediaType,
        IfNoneMatch: "*",
      }),
      { abortSignal: AbortSignal.timeout(30_000) },
    );
    return;
  }
  await fs.writeFile(await localPath(row.objectKey, true), bytes, { flag: "wx", mode: 0o600 });
}

function typeFor(key: string) {
  return key.endsWith(".m4a") ? "audio/mp4" : key.endsWith(".ogg") ? "audio/ogg" : "audio/webm";
}

export async function loadAudioObject(
  row: Stored & Partial<Pick<Upload, "mediaType" | "digest" | "declaredBytes">>,
) {
  let bytes: Uint8Array;
  if (resolveBackend(row) === "r2") {
    const obj = await getR2Client().send(
      new GetObjectCommand({
        Bucket: getR2BucketName(),
        Key: row.objectKey,
        Range: `bytes=0-${MAX_AUDIO_BYTES}`,
      }),
      { abortSignal: AbortSignal.timeout(25_000) },
    );
    if (!obj.Body || !obj.ContentLength || obj.ContentLength > MAX_AUDIO_BYTES)
      throw new Error("INVALID_AUDIO");
    bytes = await obj.Body.transformToByteArray();
  } else {
    const dest = await localPath(row.objectKey);
    const stat = await fs.lstat(dest);
    if (!stat.isFile() || stat.size > MAX_AUDIO_BYTES) throw new Error("INVALID_AUDIO");
    bytes = await fs.readFile(dest);
  }
  const contentType = mediaType(row.mediaType || typeFor(row.objectKey));
  if (
    !contentType ||
    (row.declaredBytes && bytes.length !== row.declaredBytes) ||
    (row.digest && digestOf(bytes) !== row.digest) ||
    !matchesContainer(bytes, contentType)
  ) {
    throw new Error("INVALID_AUDIO");
  }
  return { bytes, contentType };
}

export async function deleteAudioObject(row: Stored) {
  if (resolveBackend(row) === "r2") {
    await getR2Client().send(
      new DeleteObjectCommand({
        Bucket: getR2BucketName(),
        Key: row.objectKey,
      }),
      { abortSignal: AbortSignal.timeout(10_000) },
    );
    return;
  }
  try {
    const file = await localPath(row.objectKey);
    await fs.rm(file, { force: true });
    await fs.rm(`${file}.meta.json`, { force: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}
