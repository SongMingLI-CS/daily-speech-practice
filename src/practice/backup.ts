import { matchesContainer, mediaType } from "@/lib/audio-format";
import { splitSentences } from "@/lib/speech-diff";
import type { Clip } from "./storage";
import { adjustDuration, toBuffer } from "./audio-metadata";

export type Row = { clip: Clip; audio: Blob };
export const FILE_TYPE = "application/octet-stream";
export const MAX_PACK = 20 * 1024 * 1024;
const BATCH = 8 * 1024 * 1024;
const MAX_TRACK = 19 * 1024 * 1024;
const MAX_ITEMS = 50;
const MAX_META = 512 * 1024;
const text = new TextEncoder();
const magic = text.encode("DSPBK001");
const HEADER = 8 + 16 + 12;

export function groupBackups(clips: Clip[]) {
  const groups: Clip[][] = [];
  let sum = 0;
  const skipped: Clip[] = [];
  for (const clip of clips) {
    if (clip.bytes > MAX_TRACK) {
      skipped.push(clip);
      continue;
    }
    if (!groups.length || sum + clip.bytes > BATCH || groups[groups.length - 1].length >= MAX_ITEMS) {
      sum = 0;
      groups.push([]);
    }
    groups[groups.length - 1].push(clip);
    sum += clip.bytes;
  }
  return { groups, skipped };
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("INVALID_ARCHIVE");
}
function day(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:19|20|21)\d{2}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
function field(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= max &&
    !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e]/.test(value)
  );
}
function validInt(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

// Rebuild the local-only data model explicitly. Never import an account, a
// server exercise ID, a submission marker, a URL or a preference revision.
export function localClip(raw: unknown): Clip {
  check(record(raw));
  const { id, lesson, day: date, savedAt, durationMs, sentence, draft, bytes, mediaType: type } = raw;
  check(
    typeof id === "string" &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id),
  );
  check(
    day(date) &&
      validInt(savedAt, 1, 8e15) &&
      validInt(durationMs, 1000, 180000) &&
      typeof draft === "boolean",
  );
  check(validInt(bytes, 16, MAX_TRACK) && field(type, 120) && mediaType(type));
  check(record(lesson) && lesson.id === undefined && !raw.sent && !raw.requestId && !raw.submittedOnly);
  const { uid, date: lessonDate, title, language, content, category, tip, picture } = lesson;
  check(
    day(lessonDate) &&
      (language === "zh" || language === "en") &&
      field(uid, 64) &&
      uid.startsWith(lessonDate + ":" + language + ":") &&
      /:\d{1,6}$/.test(uid) &&
      uid.split(":").length === 3,
  );
  check(
    field(title, 120) &&
      field(category, 48) &&
      field(tip, 500) &&
      field(content, 4000) &&
      validInt(picture, 0, 3),
  );
  check(sentence === null || validInt(sentence, 0, splitSentences(content).length - 1));
  return {
    id,
    lesson: { uid, date: lessonDate, title, language, content, category, tip, picture },
    day: date,
    savedAt,
    durationMs,
    sentence,
    draft,
    bytes,
    mediaType: type,
  };
}

async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  check(passphrase.trim().length >= 10 && passphrase.length <= 128);
  const key = await crypto.subtle.importKey("raw", text.encode(passphrase), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, hash: "SHA-256", iterations: 600000 },
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

// v1 = fixed version + new salt + random nonce + authenticated ciphertext.
// Inside the ciphertext: big-endian metadata length, UTF-8 JSON, original
// audio bytes. No base64 expansion, filenames or metadata in the clear.
export async function pack(rows: Row[], passphrase: string) {
  check(rows.length > 0 && rows.length <= MAX_ITEMS);
  const clips = rows.map((r) => localClip(r.clip));
  check(new Set(clips.map((x) => x.id)).size === clips.length);
  const meta = text.encode(JSON.stringify(clips));
  const total = 4 + meta.length + clips.reduce((n, c) => n + c.bytes, 0);
  check(meta.length <= MAX_META && HEADER + total + 16 <= MAX_PACK);
  const plain = new Uint8Array(total);
  new DataView(plain.buffer).setUint32(0, meta.length);
  plain.set(meta, 4);
  let pos = 4 + meta.length;
  for (const { clip, audio } of rows) {
    check(audio.size === clip.bytes && mediaType(audio.type) === mediaType(clip.mediaType));
    const bytes = new Uint8Array(await toBuffer(audio));
    check(matchesContainer(bytes, mediaType(clip.mediaType)!));
    plain.set(bytes, pos);
    pos += bytes.length;
  }
  const header = crypto.getRandomValues(new Uint8Array(HEADER));
  header.set(magic);
  const key = await derive(passphrase, header.slice(8, 24));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: header.slice(24), additionalData: header },
    key,
    plain,
  );
  return new Blob([header, cipher], { type: FILE_TYPE });
}

export async function unpack(file: Blob, passphrase: string): Promise<Row[]> {
  check(file.size > HEADER + 20 && file.size <= MAX_PACK);
  const bytes = new Uint8Array(await toBuffer(file));
  check(magic.every((b, i) => bytes[i] === b));
  const header = bytes.slice(0, HEADER);
  const key = await derive(passphrase, header.slice(8, 24));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: header.slice(24), additionalData: header },
    key,
    bytes.subarray(HEADER),
  );
  const length = new DataView(plain).getUint32(0);
  check(length > 0 && length <= MAX_META && 4 + length < plain.byteLength);
  const raw: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(plain, 4, length)),
  );
  check(Array.isArray(raw) && raw.length > 0 && raw.length <= MAX_ITEMS);
  const clips = raw.map(localClip);
  check(new Set(clips.map((x) => x.id)).size === clips.length);
  let pos = 4 + length;
  const result = clips.map((clip) => {
    check(pos + clip.bytes <= plain.byteLength);
    const data = new Uint8Array(plain, pos, clip.bytes);
    check(matchesContainer(data, mediaType(clip.mediaType)!));
    pos += clip.bytes;
    return { clip: adjustDuration(clip, data), audio: new Blob([data], { type: clip.mediaType }) };
  });
  check(pos === plain.byteLength);
  return result;
}
