import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
export const base = "http://127.0.0.1:33671";
export function client() {
  const cookies = new Map();
  return async (path, method = "GET", data, extra = {}) => {
    const headers = {
      cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; "),
      origin: base,
      ...extra,
    };
    const opts = { method, headers, redirect: "manual", signal: AbortSignal.timeout(15000) };
    if (data instanceof URLSearchParams || data instanceof Uint8Array) opts.body = data;
    else if (data !== undefined) {
      opts.body = JSON.stringify(data);
      headers["content-type"] = "application/json";
    }
    const res = await fetch(base + "/api/" + path, opts);
    for (const row of res.headers.getSetCookie()) {
      const kv = row.split(";")[0];
      const idx = kv.indexOf("=");
      if (idx >= 0) cookies.set(kv.slice(0, idx), kv.slice(idx + 1));
    }
    if (res.headers.get("content-type")?.startsWith("audio/"))
      return {
        status: res.status,
        bytes: new Uint8Array(await res.arrayBuffer()),
        headers: res.headers,
      };
    const obj = await res.json().catch(() => ({ code: "NOT_JSON" }));
    return {
      status: res.status,
      data: obj.data,
      code: obj.code,
      obj,
      retryAfter: res.headers.get("retry-after"),
    };
  };
}
export function expect(r, status, where) {
  if (r.status !== status)
    throw new Error(
      where + " expected " + status + " got " + r.status + " (" + (r.code ?? "no code") + ")",
    );
  return r.data;
}
export async function until(fn, label) {
  for (let n = 0; n < 80; n++) {
    const value = await fn();
    if (value) return value;
    await delay(125);
  }
  throw new Error("Timeout in " + label);
}
export async function login(c, email, password, valid = true) {
  const csrf = (await c("auth/csrf")).obj.csrfToken;
  assert(csrf);
  const r = await c(
    "auth/callback/credentials",
    "POST",
    new URLSearchParams({
      csrfToken: csrf,
      email,
      password,
      json: "true",
      callbackUrl: base + "/",
    }),
  );
  if (valid) expect(r, 200, "login");
  const session = (await c("auth/session")).obj;
  assert.equal(!!session?.user?.id, valid, "session validity");
}

// Generated tones only. Never read a recording supplied by the environment.
export function tone(format = "webm", seconds = 2, hz = 440) {
  const file = format === "m4a" ? join(tmpdir(), randomUUID() + ".m4a") : null;
  const codec =
    format === "mp4" || file
      ? ["-c:a", "aac", "-b:a", "96k", ...(file ? [] : ["-movflags", "frag_keyframe+empty_moov"])]
      : ["-c:a", "libopus", "-vbr", "off", "-b:a", "48k"];
  const ff = spawnSync(
    process.env.PRACTICE_FFMPEG || "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=" + hz + ":sample_rate=48000:duration=" + seconds,
      ...codec,
      "-f",
      file ? "mp4" : format,
      file ?? "pipe:1",
    ],
    { maxBuffer: 5_000_000, windowsHide: true, timeout: 20000 },
  );
  if (ff.status !== 0) throw new Error("Could not create audio fixture");
  try {
    return new Uint8Array(file ? readFileSync(file) : ff.stdout);
  } finally {
    if (file) unlinkSync(file);
  }
}
