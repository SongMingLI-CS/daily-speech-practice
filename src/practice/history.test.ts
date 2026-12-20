import { describe, it, expect } from "vitest";
import { appendHistory } from "./history";
import type { History, RemotePoint } from "./cloud";
const point = (id: number): RemotePoint => ({
  exerciseId: id,
  date: "2026-11-15",
  title: "春日",
  category: "朗读",
  language: "zh",
  durationMs: 2100,
  score: 60,
  scoreVersion: "coverage-v2",
  assessedAt: "2026-11-15T14:00Z",
});
const previous: History = {
  today: "2026-11-16",
  points: [point(3), point(2)],
  selected: "",
  cursor: "2026-11-15.2",
  days: [{ day: "2026-11-15", count: 3, score: 60 }],
  moreUnfinished: false,
  unfinished: [],
};
const more = { selected: "", cursor: null, points: [{ ...point(2), score: 70 }, point(1), point(1)] };
describe("分页读取", () => {
  it("旧日历复用，交叠记录与页内重复不覆盖已展示的版本", () => {
    const result = appendHistory(previous, more, previous.cursor!);
    expect(result?.days).toBe(previous.days);
    expect(result?.points.map((p) => p.exerciseId)).toEqual([3, 2, 1]);
    expect(result?.points[1].score).toBe(60);
    expect(result?.cursor).toBeNull();
  });
  it("切换日期、清空列表和游标变化后不接受旧页面", () => {
    expect(appendHistory(null, more, previous.cursor!)).toBeNull();
    expect(appendHistory(previous, { ...more, selected: "2026-11-15" }, previous.cursor!)).toBe(
      previous,
    );
    expect(appendHistory(previous, more, "2026-11-15.4")).toBe(previous);
  });
});
