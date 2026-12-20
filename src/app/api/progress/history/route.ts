import { and, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { exercises as e, userProgress as p, audioUploads as a } from "@/db/schema";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";
import { formatDateKey } from "@/lib/date";
import { buildStreakStats } from "@/lib/streak";
import { getUserTimeZone } from "@/lib/user-settings";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("history", user.id, "读取次数较多，请稍后再试");
  if (limited) return limited;
  const selected = req.nextUrl.searchParams.get("day") ?? "";
  if (
    selected &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(selected) ||
      selected.startsWith("0000") ||
      !Number.isFinite(Date.parse(selected)) ||
      new Date(selected).toISOString().slice(0, 10) !== selected)
  )
    return apiError("INVALID_DAY", "日期无效", 400);
  const cursor = req.nextUrl.searchParams.get("cursor");
  const parts = cursor?.match(/^(\d{4}-\d{2}-\d{2})\.(\d{1,10})$/);
  if (
    cursor &&
    (!parts ||
      parts[1].startsWith("0000") ||
      !Number.isFinite(Date.parse(parts[1])) ||
      new Date(parts[1]).toISOString().slice(0, 10) !== parts[1] ||
      Number(parts[2]) < 1 ||
      Number(parts[2]) > 2147483647)
  )
    return apiError("BAD_CURSOR", "请重新加载记录", 400);
  const visible = and(
    eq(p.userId, user.id),
    eq(p.status, "completed"),
    isNotNull(p.score),
    isNotNull(p.practiceDay),
  );
  try {
    const rows = await db
      .select({
        row: p.id,
        exerciseId: p.exerciseId,
        date: p.practiceDay,
        score: p.score,
        title: e.title,
        language: e.language,
        category: e.category,
        completedAt: p.completedAt,
        durationMs: p.audioDurationMs,
        scoreVersion: p.scoreVersion,
        assessedAt: p.assessedAt,
      })
      .from(p)
      .innerJoin(e, eq(e.id, p.exerciseId))
      .where(
        and(
          visible,
          selected ? eq(p.practiceDay, selected) : undefined,
          parts
            ? or(
                lt(p.practiceDay, parts[1]),
                and(eq(p.practiceDay, parts[1]), lt(p.id, Number(parts[2]))),
              )
            : undefined,
        ),
      )
      .orderBy(desc(p.practiceDay), desc(p.id))
      .limit(31);
    const page = rows.slice(0, 30);
    const tail = page.at(-1);
    const details = {
      points: page,
      selected,
      cursor: rows.length > 30 && tail ? `${tail.date}.${tail.row}` : null,
    };
    // Later pages reuse the first page's calendar and queue. Older clients
    // continue to receive the full envelope unless they opt in explicitly.
    if (parts && req.nextUrl.searchParams.get("view") === "page") return apiSuccess(details);
    const days = await db
      .select({
        day: p.practiceDay,
        count: sql<number>`count(*)::int`,
        score: sql<
          number | null
        >`round(avg(${p.score}) filter (where ${p.scoreVersion}='coverage-v2'),1)::float`,
      })
      .from(p)
      .where(visible)
      .groupBy(p.practiceDay)
      .orderBy(desc(p.practiceDay));
    const queue = await db
      .select({
        exerciseId: p.exerciseId,
        title: e.title,
        day: a.practiceDay,
        attemptId: a.id,
        state: a.state,
        hasResult: sql<boolean>`${p.status}='completed' and ${p.score} is not null`,
      })
      .from(a)
      .innerJoin(
        p,
        and(eq(p.activeUploadId, a.id), eq(a.userId, p.userId), eq(a.exerciseId, p.exerciseId)),
      )
      .innerJoin(e, eq(e.id, a.exerciseId))
      .where(and(eq(a.userId, user.id), inArray(a.state, ["pending", "processing", "failed"])))
      .orderBy(desc(a.submittedAt), desc(a.id))
      .limit(21);
    const zone = await getUserTimeZone(user.id);
    const today = formatDateKey(new Date(), zone);
    return apiSuccess({
      ...details,
      unfinished: queue.slice(0, 20),
      moreUnfinished: queue.length > 20,
      days,
      stats: buildStreakStats(
        days.map((x) => x.day!),
        today,
      ),
      today,
      zone,
    });
  } catch {
    return apiError("HISTORY_FAILED", "记录暂时无法读取，稍后可重试", 503);
  }
}
