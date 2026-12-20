import { describe, it, expect } from "vitest";
import { pollDelay, retryDelay } from "./polling";
describe("多项评分共用查询预算", () => {
  it.each([1, 2, 3, 5, 10, 20])("稳定轮询 %i 项每小时最多 1800 次", (count) => {
    const delay = pollDelay(count, 0, 0);
    expect(Math.ceil(3600000 / delay) * count).toBeLessThanOrEqual(1800);
  });
  it("退避后仍遵守服务器要求的等待", () => {
    expect(pollDelay(1, 0, 5000)).toBe(5000);
    expect(pollDelay(1, 1, 0)).toBe(8000);
    expect(pollDelay(1, 10, 0)).toBe(60000);
    expect(pollDelay(2, 4, 120000)).toBe(120000);
  });
  it("解析秒和 HTTP 时间，忽略异常值，避免计时器溢出", () => {
    expect(retryDelay(" 17 ")).toBe(17000);
    expect(retryDelay("Thu, 01 Jan 1970 00:01:00 GMT", 10000)).toBe(50000);
    expect(retryDelay("Thu, 01 Jan 1970 00:01:00 GMT", 90000)).toBe(0);
    expect(retryDelay("123456789")).toBe(86400000);
    for (const s of [null, "", "-5", "NaN", "0.5", "foo"]) expect(retryDelay(s)).toBe(0);
  });
});
