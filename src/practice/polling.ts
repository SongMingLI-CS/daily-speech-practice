// Retry-After is either delay-seconds or an HTTP date. Limit the accepted
// horizon to a day, well below the browser's signed timer overflow.
export function retryDelay(value: string | null, now = Date.now()) {
  const text = value?.trim() ?? "";
  if (!text) return 0;
  const ms = /^\d+$/.test(text)
    ? Number(text) * 1000
    : /^[A-Za-z]{3}, .* GMT$/.test(text)
      ? Date.parse(text) - now
      : 0;
  return Number.isFinite(ms) ? Math.min(86400000, Math.max(0, ms)) : 0;
}

// One visible steady-state tab should reserve at least 1200 of the 3000
// hourly reads for other actions. Server hints outrank local backoff.
export function pollDelay(count: number, errors: number, serverMs: number) {
  const backoff = Math.min(60000, 4000 * 2 ** Math.min(4, errors));
  return Math.max(2000 * count, backoff, serverMs);
}
