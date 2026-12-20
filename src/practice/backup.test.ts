import { describe, expect, it } from "vitest";
import { groupBackups, localClip, pack, unpack, MAX_PACK } from "./backup";
import { lessonsFor } from "./library";
import type { Clip } from "./storage";
const secret = crypto.randomUUID();
const audio = new Blob(["0000ftypM4A 123456789"], { type: "audio/mp4" });
const sample: Clip = {
  id: crypto.randomUUID(),
  lesson: lessonsFor("2026-03-21", "zh", 3)[1],
  day: "2026-03-22",
  durationMs: 1800,
  sentence: 0,
  draft: true,
  bytes: audio.size,
  mediaType: audio.type,
  savedAt: 1400000,
};
describe("本机练习的可携带备份", () => {
  it("跨端往返只带练习与原音，重复导出时重新生成盐和随机数", async () => {
    const rows = [
      { clip: { ...sample, deviceVersion: 7 }, audio },
      { clip: { ...sample, id: crypto.randomUUID(), draft: false, sentence: null }, audio },
    ];
    const first = await pack(rows, secret),
      next = await pack(rows, secret);
    expect(await first.text()).not.toContain(sample.lesson.title);
    expect(new Uint8Array(await first.arrayBuffer())).not.toEqual(
      new Uint8Array(await next.arrayBuffer()),
    );
    const restored = await unpack(first, secret);
    expect(restored).toHaveLength(2);
    expect(restored[0].clip).toEqual(sample);
    expect(restored[1].clip).toEqual(rows[1].clip);
    expect(new Uint8Array(await restored[0].audio.arrayBuffer())).toEqual(
      new Uint8Array(await audio.arrayBuffer()),
    );
  }, 15000);
  it("口令错误、文件残缺和错误类型不产生部分导入", async () => {
    const result = await pack([{ clip: sample, audio }], secret);
    await expect(unpack(result, crypto.randomUUID())).rejects.toThrow();
    await expect(unpack(result.slice(0, result.size - 2), secret)).rejects.toThrow();
    await expect(unpack(audio, secret)).rejects.toThrow();
    await expect(
      pack(
        [
          { clip: sample, audio },
          { clip: sample, audio },
        ],
        secret,
      ),
    ).rejects.toThrow();
    await expect(
      pack(
        [{ clip: sample, audio: new Blob([new Uint8Array(sample.bytes)], { type: audio.type }) }],
        secret,
      ),
    ).rejects.toThrow();
  }, 15000);
  it.each([
    { lesson: { ...sample.lesson, id: 1 } },
    { day: "2025-02-29" },
    { sent: true },
    { requestId: "pending" },
    { sentence: 9999 },
    { bytes: MAX_PACK + 1 },
    { durationMs: 180001 },
    { mediaType: "text/plain" },
    { id: "invalid" },
    { draft: 1 },
  ])("拒绝不可移植记录 %#", (bad) => {
    expect(() => localClip({ ...sample, ...bad })).toThrow();
  });
  it("按大小与条数分组，未纳入的录音显式列出", () => {
    const items = [
      ...Array.from({ length: 51 }, () => sample),
      { ...sample, bytes: 9 * 1024 * 1024 },
      { ...sample, bytes: MAX_PACK },
    ];
    const { groups, skipped } = groupBackups(items);
    expect(groups.map((x) => x.length)).toEqual([50, 1, 1]);
    expect(skipped).toEqual([items[52]]);
  });
});
