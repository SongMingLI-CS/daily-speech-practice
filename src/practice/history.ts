import type { History } from "./cloud";
export type HistoryPage = Pick<History, "points" | "cursor" | "selected">;

export function appendHistory(old: History | null, page: HistoryPage, requested: string) {
  // A late page must not append to a freshly selected day or replace a
  // newer version of a row already in view.
  if (!old || old.cursor !== requested || old.selected !== page.selected) return old;
  const known = new Set(old.points.map((row) => row.exerciseId));
  const added = page.points.filter((row) => {
    if (known.has(row.exerciseId)) return false;
    known.add(row.exerciseId);
    return true;
  });
  return { ...old, points: [...old.points, ...added], cursor: page.cursor };
}
