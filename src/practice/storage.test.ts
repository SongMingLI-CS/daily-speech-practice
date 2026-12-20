import { describe, expect, it } from "vitest";
import { lessonsFor } from "./library";
import { sameVersion, releaseSubmission, type Clip } from "./storage";

const base: Clip = {
  id: "local",
  lesson: lessonsFor("2026-12-01", "zh", 1)[0],
  day: "2026-12-01",
  savedAt: 100,
  durationMs: 1400,
  sentence: null,
  bytes: 4080,
  mediaType: "audio/webm",
  draft: false,
};
describe("本机草稿与云端尝试相互独立", () => {
  it("只取到上传许可就中断，撤销后仍为草稿", () => {
    const released = releaseSubmission({ ...base, draft: true, requestId: "reserved", revision: 3 });
    expect(released).toMatchObject({ sent: false, draft: true, deviceVersion: 1 });
    expect(released.requestId).toBeUndefined();
    expect(released.revision).toBeUndefined();
  });
  it("只提交到云端的副本撤回后不计本机打卡", () => {
    const released = releaseSubmission({
      ...base,
      sent: true,
      submittedOnly: true,
      attemptId: "remote",
    });
    expect(released.draft).toBe(true);
    expect(released.attemptId).toBeUndefined();
  });
  it("已明确确认的本机录音保留当天和保存时间", () => {
    const released = releaseSubmission({ ...base, sent: true, deviceVersion: 7 });
    expect(released).toMatchObject({ ...base, sent: false, deviceVersion: 8 });
    expect(sameVersion(released, { ...base, deviceVersion: 7 })).toBe(false);
  });
  it("未升级的本机记录按第零版处理，失效窗口不能删除新版或其他录音", () => {
    expect(sameVersion(base, { ...base, deviceVersion: 0 })).toBe(true);
    expect(sameVersion({ ...base, id: "other" }, base)).toBe(false);
    expect(sameVersion(undefined, base)).toBe(false);
    expect(sameVersion({ ...base, deviceVersion: 1 }, base)).toBe(false);
  });
});
