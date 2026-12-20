import { describe, expect, it } from "vitest";
import { LocalWindows } from "./rate-window";
describe("单实例限流窗口", () => {
  it("计数止于限额，拒绝不会延长截止时间", () => {
    const state = new LocalWindows();
    expect(state.consume("a", 2, 90000, 0).remaining).toBe(1);
    expect(state.consume("a", 2, 90000, 1).success).toBe(true);
    expect(state.consume("a", 2, 90000, 89999)).toEqual({
      success: false,
      remaining: 0,
      limit: 2,
      reset: 90000,
    });
    expect(state.consume("a", 2, 90000, 90000).success).toBe(true);
  });
  it("达到容量时不挤掉已有窗口，新请求触发过期回收", () => {
    const state = new LocalWindows(2);
    state.consume("a", 1, 60000, 0);
    state.consume("b", 1, 32000, 2);
    expect(() => state.consume("c", 1, 60000, 4)).toThrow("LIMIT_CAPACITY");
    expect(state.consume("a", 1, 60000, 5).success).toBe(false);
    expect(state.consume("c", 1, 60000, 34000).success).toBe(true);
    expect(state.size).toBe(2);
    state.consume("d", 1, 60000, 99000);
    expect(state.size).toBe(1);
  });
});
