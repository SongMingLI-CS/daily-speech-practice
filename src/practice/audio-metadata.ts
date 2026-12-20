import { mediaType } from "@/lib/audio-format";
import type { Clip } from "./storage";

// Older Android WebViews implement FileReader but not Blob.arrayBuffer.
export async function toBuffer(blob: Blob): Promise<ArrayBuffer> {
  return typeof blob.arrayBuffer === "function"
    ? await blob.arrayBuffer()
    : await new Promise<ArrayBuffer>((ok, no) => {
        const reader = new FileReader();
        reader.onload = () =>
          reader.result instanceof ArrayBuffer ? ok(reader.result) : no(new Error("READ_FAILED"));
        reader.onerror = () => no(reader.error);
        reader.readAsArrayBuffer(blob);
      });
}

// Our native recorder writes an audio-only ISO BMFF file. The WebView may
// lack an AAC decoder, so use the movie timeline for the displayed length.
// This hint never serves as proof of decodability or replaces server checks.
export function movieDurationMs(data: Uint8Array): number | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const uint = (at: number) => view.getUint32(at);
  function box(type: number, start: number, end: number) {
    // Walk siblings only. Never search in media payload or follow arbitrary nesting.
    for (let at = start, count = 0; count < 64 && at + 8 <= end; count++) {
      let size = uint(at);
      let header = 8;
      if (size === 1) {
        if (at + 16 > end || uint(at + 8) !== 0) return;
        header = 16;
        size = uint(at + 12);
      } else if (size === 0) {
        size = end - at;
      }
      if (size < header || size > end - at) return;
      if (uint(at + 4) === type) return { body: at + header, end: at + size };
      at += size;
    }
  }
  if (data.byteLength < 16 || uint(4) !== 0x66747970) return; // ftyp
  const movie = box(0x6d6f6f76, 0, data.byteLength); // moov
  if (!movie) return;
  const header = box(0x6d766864, movie.body, movie.end); // mvhd
  if (!header || header.body + 20 > header.end) return;
  const version = view.getUint8(header.body);
  if (version > 1 || (version === 1 && header.body + 32 > header.end)) return;
  const scaleAt = header.body + (version === 0 ? 12 : 20);
  const scale = uint(scaleAt);
  if (!scale) return;
  const high = version === 1 ? uint(scaleAt + 4) : 0;
  const low = uint(scaleAt + (version === 0 ? 4 : 8));
  if (version === 0 && low === 0xffffffff) return;
  const ticks = high * 4294967296 + low;
  if (!Number.isSafeInteger(ticks)) return;
  const duration = Math.round((ticks / scale) * 1000);
  return duration >= 1000 && duration <= 180000 ? duration : undefined;
}

export function adjustDuration(clip: Clip, data: Uint8Array): Clip {
  if (mediaType(clip.mediaType) !== "audio/mp4" || data.byteLength !== clip.bytes) return clip;
  const ms = movieDurationMs(data);
  return ms && ms !== clip.durationMs ? { ...clip, durationMs: ms } : clip;
}

export async function measuredClip(clip: Clip, audio: Blob) {
  if (mediaType(clip.mediaType) !== "audio/mp4" || audio.size !== clip.bytes || audio.size > 20971520)
    return clip;
  try {
    return adjustDuration(clip, new Uint8Array(await toBuffer(audio)));
  } catch {
    // Metadata is optional. A failed probe must not discard the only copy.
    return clip;
  }
}
