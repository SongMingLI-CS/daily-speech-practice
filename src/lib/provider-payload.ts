// Bound decoded bytes even for a compressed response with no usable length.
// Malformed payloads must not appear in errors or logs.
export async function readProviderJson(response: Response, limit = 1_048_576): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("INVALID_RESPONSE");
  try {
    if (Number(response.headers.get("content-length")) > limit) throw new Error("INVALID_RESPONSE");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let length = 0,
      body = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > limit) throw new Error("INVALID_RESPONSE");
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch {
    await reader.cancel().catch(() => {});
    throw new Error("INVALID_RESPONSE");
  } finally {
    reader.releaseLock();
  }
}
