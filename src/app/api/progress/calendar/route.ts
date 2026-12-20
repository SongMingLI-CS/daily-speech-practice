import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import { NextRequest } from "next/server";

import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { userProgress } from "@/db/schema";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";
import { formatDateKey } from "@/lib/date";
import { getUserTimeZone } from "@/lib/user-settings";

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

interface CalendarResponse {
  month: string;
  practiced: number;
  avgScore: number | null;
  todayPracticed: boolean;
  days: Array<{ date: string; count: number; score: number | null }>;
}

export async function GET(request: NextRequest) {
  const currentUser = await getCurrentUser();
  if (!currentUser) return apiError("UNAUTHORIZED", "请先登录", 401);

  const limited = await getRateLimitResponse("history", currentUser.id, "日历查询过于频繁，请稍后再试");
  if (limited) return limited;

  const month = request.nextUrl.searchParams.get("month") ?? "";
  if (!MONTH_PATTERN.test(month)) {
    return apiError("VALIDATION_ERROR", "month 参数格式应为 YYYY-MM", 400);
  }

  try {
    const timeZone = await getUserTimeZone(currentUser.id);

    const [year, mon] = month.split("-").map(Number);
    if (year < 1970 || year > 9999) return apiError("INVALID_MONTH", "月份超出范围", 400);
    const first = month + "-01",
      last = month + "-" + new Date(Date.UTC(year, mon, 0)).getUTCDate();
    const completedRows = await db
      .select({
        day: userProgress.practiceDay,
        score: userProgress.score,
        version: userProgress.scoreVersion,
      })
      .from(userProgress)
      .where(
        and(
          eq(userProgress.userId, currentUser.id),
          eq(userProgress.status, "completed"),
          isNotNull(userProgress.score),
          gte(userProgress.practiceDay, first),
          lte(userProgress.practiceDay, last),
        ),
      );

    const byDate = new Map<string, { sum: number; count: number; measured: number }>();
    for (const row of completedRows) {
      if (!row.day) continue;
      const key = row.day;
      if (!key.startsWith(`${month}-`)) continue;
      const bucket = byDate.get(key) ?? { sum: 0, count: 0, measured: 0 };
      if (row.version === "coverage-v2" && row.score !== null) {
        bucket.sum += row.score;
        bucket.measured++;
      }
      bucket.count += 1;
      byDate.set(key, bucket);
    }

    const todayKey = formatDateKey(new Date(), timeZone);
    const days = Array.from(byDate.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([date, { sum, count, measured }]) => ({
        date,
        count,
        score: measured ? Math.round((sum / measured) * 10) / 10 : null,
      }));

    const practiced = days.length;
    const scores = days.flatMap((day) => (day.score === null ? [] : [day.score]));
    const avgScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    const data: CalendarResponse = {
      month,
      practiced,
      avgScore: avgScore === null ? null : Math.round(avgScore * 10) / 10,
      todayPracticed: byDate.has(todayKey),
      days,
    };

    return apiSuccess(data, "获取打卡日历成功");
  } catch {
    return apiError("CALENDAR_FAILED", "获取打卡日历失败，请稍后重试", 500);
  }
}
