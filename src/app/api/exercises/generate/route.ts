import { randomUUID } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { exerciseGenerationLocks as locks, exercises } from "@/db/schema";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";
import { getTodayDateString } from "@/lib/date";
import { fetchExercisesByDate, loadExercisesWithProgress } from "@/lib/exercise-queries";
import { callProvider } from "@/lib/provider";
import { getUserTimeZone } from "@/lib/user-settings";
import { lessonsFor, type Language } from "@/practice/library";
import { validateExercises } from "@/lib/generation";

export const maxDuration = 90;
const schema = z.object({
  language: z.enum(["zh", "en"]),
  count: z.union([z.literal(1), z.literal(3), z.literal(5)]),
});

async function material(language: Language, day: string, need: number, prior: string[], owner: string) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (key && process.env.ENABLE_AI_MATERIAL === "1") {
    const model = "deepseek-chat";
    try {
      return await callProvider(
        { operationId: owner, stage: "generate", model },
        "https://api.deepseek.com/v1/chat/completions",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: "system",
                content:
                  "请写原创口才练习，返回纯 JSON 数组，每项仅含 title、category、content 三个字符串，内容适合日常朗读。",
              },
              {
                role: "user",
                content:
                  "生成 " + need + " 篇 " + language + " 朗读材料。每篇中文约 100 字，英文约 70 词。",
              },
            ],
            temperature: 0.65,
            max_tokens: 3200,
          }),
        },
        45000,
        (response) => {
          const raw = z
            .object({
              choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
            })
            .parse(response);
          return validateExercises(raw.choices[0].message.content, language, need, prior);
        },
      );
    } catch {
      /* Unusable upstream output falls back to curated material. */
    }
  }
  return lessonsFor(day, language, 5)
    .filter((x) => !prior.includes(x.content))
    .slice(0, need)
    .map(({ title, category, content }) => ({ title, category, content }));
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("VALIDATION_ERROR", "请选择练习语言和篇数", 400);
  const { language, count } = parsed.data;
  const date = getTodayDateString(await getUserTimeZone(user.id));
  const response = async (generated: number) =>
    apiSuccess({
      cached: !generated,
      generated,
      date,
      language,
      count,
      ...(await loadExercisesWithProgress(user.id, language, count, date)),
    });
  const busy = () => apiError("GENERATION_IN_PROGRESS", "练习正在更新，请稍后刷新", 409);
  const token = randomUUID();
  const owned = and(eq(locks.date, date), eq(locks.language, language), eq(locks.ownerToken, token));
  try {
    if ((await fetchExercisesByDate(language, date)).length >= count) return await response(0);
    const limited = await getRateLimitResponse("generate", user.id, "生成请求太频繁，请稍后再试");
    if (limited) return limited;
    const lease = { ownerToken: token, lockedUntil: sql`clock_timestamp() + interval '75 seconds'` };
    const [acquired] = await db
      .insert(locks)
      .values({ date, language, ...lease })
      .onConflictDoUpdate({
        target: [locks.date, locks.language],
        set: lease,
        setWhere: lt(locks.lockedUntil, sql`clock_timestamp()`),
      })
      .returning();
    if (!acquired) return busy();
    try {
      const refreshed = await fetchExercisesByDate(language, date);
      const need = count - refreshed.length;
      if (need <= 0) return await response(0);
      const generated = await material(
        language,
        date,
        need,
        refreshed.map((x) => x.content),
        token,
      );
      const committed = await db.transaction(async (tx) => {
        const [lock] = await tx
          .select()
          .from(locks)
          .where(and(owned, gt(locks.lockedUntil, sql`clock_timestamp()`)))
          .for("update");
        if (!lock) return false;
        const used = new Set(refreshed.map((x) => x.index));
        const free = [1, 2, 3, 4, 5].filter((i) => !used.has(i));
        await tx
          .insert(exercises)
          .values(generated.map((item, i) => ({ ...item, language, date, index: free[i] })));
        return true;
      });
      return committed ? await response(need) : busy();
    } finally {
      await db
        .delete(locks)
        .where(owned)
        .catch(() => console.warn("[generation] lease will expire"));
    }
  } catch {
    return apiError("GENERATION_FAILED", "获取练习失败，请稍后重试", 503);
  }
}
