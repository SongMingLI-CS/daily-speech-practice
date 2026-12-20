import "server-only";
import { isServiceEndpoint } from "./service-endpoint";

// Permit an upload only when the worker can safely use the same configuration.
export function transcriptionConfig() {
  const key = process.env.TRANSCRIPTION_API_KEY || process.env.OPENAI_API_KEY;
  if (!key?.trim()) return null;
  const base = process.env.OPENAI_TRANSCRIPTION_BASE_URL || "https://api.openai.com/v1";
  if (!isServiceEndpoint(base)) return null;
  return { key, url: base.replace(/\/+$/, "") + "/audio/transcriptions" };
}
