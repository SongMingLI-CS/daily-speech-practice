import { describe, it, expect } from "vitest";
import { readProviderJson } from "./provider-payload";

describe("provider response boundary", () => {
  it("keeps UTF-8 characters across chunk boundaries", async () => {
    const bytes = new TextEncoder().encode('{"text":"晨风"}');
    const stream = new ReadableStream({
      start(c) {
        for (const b of bytes) c.enqueue(new Uint8Array([b]));
        c.close();
      },
    });
    expect(await readProviderJson(new Response(stream), bytes.length)).toEqual({ text: "晨风" });
  });
  it("refuses a long response even when no length was declared", async () => {
    await expect(readProviderJson(new Response('{"text":"晨风"}'), 12)).rejects.toThrow(
      "INVALID_RESPONSE",
    );
  });
  it("cancels a response when the declaration exceeds the budget", async () => {
    let canceled = false;
    const stream = new ReadableStream({
      cancel() {
        canceled = true;
      },
    });
    await expect(
      readProviderJson(new Response(stream, { headers: { "content-length": "99" } }), 8),
    ).rejects.toThrow("INVALID_RESPONSE");
    expect(canceled).toBe(true);
  });
  it.each([null, "", "not-json", new Uint8Array([34, 255, 34])])(
    "sanitizes invalid input",
    async (body) => {
      await expect(readProviderJson(new Response(body))).rejects.toThrow(/^INVALID_RESPONSE$/);
    },
  );
});
