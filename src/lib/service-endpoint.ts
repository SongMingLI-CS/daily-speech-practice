// Endpoints carrying credentials, transcripts or recordings require TLS.
// Plain HTTP is reserved for isolated loopback services and test fixtures.
export function isServiceEndpoint(value: string): boolean {
  if (!/^https?:\/\//i.test(value) || /[\s\\?#]/.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || !url.hostname) return false;
    return url.protocol === "https:" || ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  } catch {
    return false;
  }
}
