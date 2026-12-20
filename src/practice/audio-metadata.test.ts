import { describe, expect, it } from "vitest";
import { adjustDuration, measuredClip, movieDurationMs } from "./audio-metadata";
import { lessonsFor } from "./library";
import type { Clip } from "./storage";
import { pack, unpack } from "./backup";

function box(name: string, payload: number[], extended = false): number[] {
  const size = payload.length + (extended ? 16 : 8);
  const type = Array.from(name, (c) => c.charCodeAt(0));
  return [
    0,
    0,
    0,
    extended ? 1 : size,
    ...type,
    ...(extended ? [0, 0, 0, 0, 0, 0, 0, size] : []),
    ...payload,
  ];
}
function file(ms = 61672, scale = 1000, version = 0) {
  const payload = new Uint8Array(version ? 112 : 100);
  const view = new DataView(payload.buffer);
  payload[0] = version;
  view.setUint32(version ? 20 : 12, scale);
  view.setUint32(version ? 28 : 16, ms);
  return new Uint8Array([
    ...box("ftyp", [77, 52, 65, 32, 0, 0, 0, 0]),
    ...box("mdat", [0, 0, 0, 0, 1, 2, 3, 4], true),
    ...box("moov", box("mvhd", Array.from(payload))),
  ]);
}
const sample: Clip = {
  id: crypto.randomUUID(),
  lesson: lessonsFor("2026-12-20", "zh", 3)[0],
  day: "2026-12-20",
  durationMs: 180000,
  sentence: null,
  draft: false,
  bytes: file().length,
  mediaType: "audio/mp4",
  savedAt: 1400000,
};
describe("本机 M4A 回听时长", () => {
  it("按时间基换算，支持版本 0、1 和带偏移的备份切片", () => {
    expect(movieDurationMs(file(44100 * 41, 44100, 1))).toBe(41000);
    const packet = new Uint8Array([9, 8, 7, ...file(), 8, 9]);
    expect(movieDurationMs(packet.subarray(3, packet.length - 2))).toBe(61672);
    expect(movieDurationMs(file(180000))).toBe(180000);
  });
  it("缺失、截断、越界和未知版本只回退，不读媒体正文内的伪头", () => {
    const bytes = file();
    for (let n = 0; n < bytes.length; n++)
      expect(movieDurationMs(bytes.subarray(0, n))).toBeUndefined();
    const embedded = new Uint8Array([...box("ftyp", [1, 2, 3, 4]), ...box("mdat", Array.from(bytes))]);
    expect(movieDurationMs(embedded)).toBeUndefined();
    for (const bad of [
      file(10),
      file(0xffffffff, 100000000),
      file(180001),
      file(1000, 0),
      file(1000, 1, 2),
    ]) {
      expect(movieDurationMs(bad)).toBeUndefined();
    }
    for (const value of [0, 1, 4, 0xffffffff]) {
      const bad = file();
      new DataView(bad.buffer).setUint32(0, value);
      expect(movieDurationMs(bad)).toBeUndefined();
    }
  });
  it("非 MP4、字节数不同与读文件失败保留原记录", async () => {
    const webm = { ...sample, mediaType: "audio/webm" };
    expect(adjustDuration(webm, file())).toBe(webm);
    expect(adjustDuration(sample, file().subarray(1))).toBe(sample);
    const unreadable = new Blob([file()]);
    unreadable.arrayBuffer = async () => {
      throw new Error("READ_FAILED");
    };
    expect(await measuredClip(sample, unreadable)).toBe(sample);
  });
  it("旧备份含错误计时时只修正新副本的时长，原音与打卡状态不变", async () => {
    const input = file();
    const audio = new Blob([input], { type: sample.mediaType });
    const phrase = crypto.randomUUID();
    const archive = await pack([{ clip: sample, audio }], phrase);
    const [copy] = await unpack(archive, phrase);
    expect(sample.durationMs).toBe(180000);
    expect(copy.clip).toEqual({ ...sample, durationMs: 61672 });
    expect(new Uint8Array(await copy.audio.arrayBuffer())).toEqual(input);
  }, 15000);
});
