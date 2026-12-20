export const ALLOWED_CONTENT_TYPES = ["audio/webm", "audio/ogg", "audio/mp4"] as const;
export type AudioMime = (typeof ALLOWED_CONTENT_TYPES)[number];

export function mediaType(value: string): AudioMime | null {
  const match = /^(audio\/(?:webm|ogg|mp4))(?:\s*;\s*codecs\s*=\s*"?[a-z0-9., -]+"?)?$/i.exec(
    value.trim(),
  );
  return match ? (match[1].toLowerCase() as AudioMime) : null;
}

// Container signatures are a preflight check. Only the transcription service
// can confirm that the recording contains intelligible speech.
export function matchesContainer(bytes: Uint8Array, type: string): boolean {
  if (bytes.length < 16) return false;
  if (type === "audio/webm") return [26, 69, 223, 163].every((b, i) => bytes[i] === b);
  if (type === "audio/ogg") return String.fromCharCode(...bytes.slice(0, 4)) === "OggS";
  return type === "audio/mp4" && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp";
}
