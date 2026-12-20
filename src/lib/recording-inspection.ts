import "server-only";
import { spawn } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { open, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  matchesContainer,
  MAX_AUDIO_BYTES,
  MAX_DURATION_MS,
  type AudioMime,
} from "./upload-validation";

export function acceptingUploads() {
  return process.env.PRACTICE_ACCEPT_UPLOADS !== "0" && process.env.PRACTICE_RUN_ASSESSMENTS !== "0";
}

function executable() {
  const configured = process.env.PRACTICE_FFMPEG;
  if (configured && !isAbsolute(configured)) throw new Error("DECODER_OFFLINE");
  return configured || "ffmpeg";
}

// Only an administrator selects the executable. No shell, remote URL,
// account information, secrets, original filename or stderr is passed back.
function run(args: string[], bytes?: Uint8Array, fd?: number) {
  return new Promise<number>((resolve, reject) => {
    const processHandle = spawn(/*turbopackIgnore: true*/ executable(), args, {
      shell: false,
      windowsHide: true,
      stdio: [fd ?? "pipe", "pipe", "ignore"],
      env: {
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TMP: process.env.TMP,
        TEMP: process.env.TEMP,
      },
    });
    let length = 0,
      interrupted = false,
      oversize = false;
    const timer = setTimeout(
      () => {
        interrupted = true;
        processHandle.kill();
      },
      bytes ? 15_000 : 3000,
    );
    processHandle.stdout!.on("data", (block: Buffer) => {
      length += block.length;
      if (length > MAX_DURATION_MS * 32) {
        oversize = true;
        processHandle.kill();
      }
    });
    processHandle.stdin?.on("error", () => {
      /* Decoder exit determines the outcome. */
    });
    processHandle.on("error", () => {
      clearTimeout(timer);
      reject(new Error("DECODER_OFFLINE"));
    });
    processHandle.on("close", (code) => {
      clearTimeout(timer);
      if (interrupted) reject(new Error("DECODER_TIMEOUT"));
      else if (code !== 0 || oversize) reject(new Error("INVALID_AUDIO"));
      else resolve(length);
    });
    processHandle.stdin?.end(bytes);
  });
}

let probe: Promise<boolean> | undefined;
let checkedAt = 0;
export function decoderAvailable() {
  if (!probe || Date.now() - checkedAt > 60_000) {
    checkedAt = Date.now();
    probe = run(["-version"]).then(
      () => true,
      () => false,
    );
  }
  return probe;
}

// Ordinary M4A files can carry their sample index after the last packet. They
// require seekable input. Use a private, unlinked handle, never a pathname or
// a file: URL in the decoder. On Windows deletion completes on last close.
async function seekable(args: string[], bytes: Uint8Array) {
  const path = join(tmpdir(), "daily-practice-" + randomUUID());
  const file = await open(/*turbopackIgnore: true*/ path, "wx+", 0o600);
  try {
    await unlink(/*turbopackIgnore: true*/ path);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesWritten } = await file.write(bytes, offset, bytes.length - offset, offset);
      if (!bytesWritten) throw new Error("DECODER_OFFLINE");
      offset += bytesWritten;
    }
    return await run(args, bytes, file.fd);
  } finally {
    await file.close();
  }
}

const format: Record<AudioMime, string> = {
  "audio/webm": "matroska",
  "audio/ogg": "ogg",
  "audio/mp4": "mov",
};
let running = 0;
export async function decodeDuration(bytes: Uint8Array, type: AudioMime) {
  if (bytes.length > MAX_AUDIO_BYTES || !matchesContainer(bytes, type))
    throw new Error("INVALID_AUDIO");
  if (!(await decoderAvailable()) || running >= 3) throw new Error("DECODER_OFFLINE");
  running++;
  try {
    // Decode one audio track to signed 16 bit mono at 16 kHz. Count the bytes
    // without saving the decoded content. No file or network protocols.
    const mp4 = type === "audio/mp4";
    const args = [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-xerror",
      "-max_alloc",
      "33554432",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-protocol_whitelist",
      mp4 ? "fd" : "pipe",
      "-f",
      format[type],
      "-i",
      mp4 ? "fd:" : "pipe:0",
      "-t",
      "181",
      "-map",
      "0:a:0",
      "-vn",
      "-sn",
      "-dn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "s16le",
      "pipe:1",
    ];
    const length = mp4 ? await seekable(args, bytes) : await run(args, bytes);
    if (length < 32_000 || length > MAX_DURATION_MS * 32) throw new Error("INVALID_AUDIO");
    return Math.round(length / 32);
  } finally {
    running--;
  }
}
