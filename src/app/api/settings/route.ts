import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { userSettings } from "@/db/schema";
import { lockUser } from "@/lib/audio-cleanup";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";
import { isValidTimeZone, resolveTimeZone } from "@/lib/date";

const settingsSchema = z
  .object({
    defaultLanguage: z.enum(["zh", "en"]),
    dailyCount: z.union([z.literal(1), z.literal(3), z.literal(5)]),
    timeZone: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(isValidTimeZone, "时区无效，请选择有效的 IANA 时区"),
  })
  .partial()
  .extend({ revision: z.number().int().nonnegative() })
  .strict()
  .refine((v) => Object.keys(v).length > 1);

export async function GET() {
  const currentUser = await getCurrentUser();
  if (!currentUser) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse(
    "settings",
    currentUser.id,
    "设置读取过于频繁，请稍后再试",
  );
  if (limited) return limited;

  const [settings] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, currentUser.id))
    .limit(1);

  return apiSuccess(
    settings
      ? { ...settings, timeZone: resolveTimeZone(settings.timeZone) }
      : {
          userId: currentUser.id,
          defaultLanguage: "zh" as const,
          dailyCount: 3,
          timeZone: "Asia/Shanghai",
          updatedAt: null,
          revision: 0,
        },
  );
}

export async function PATCH(request: NextRequest) {
  const currentUser = await getCurrentUser();
  if (!currentUser) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse(
    "settings",
    currentUser.id,
    "设置更新过于频繁，请稍后再试",
  );
  if (limited) return limited;

  const parsed = settingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "个人设置格式不正确", 400);
  }

  const { revision, ...changes } = parsed.data;
  return db.transaction(async (tx) => {
    if (!(await lockUser(tx, currentUser))) return apiError("UNAUTHORIZED", "请重新登录", 401);
    if (revision !== 0) {
      const [current] = await tx
        .select({ revision: userSettings.revision })
        .from(userSettings)
        .where(eq(userSettings.userId, currentUser.id));
      if (!current || current.revision !== revision)
        return apiError("SETTINGS_CHANGED", "偏好已在其他窗口更新，请刷新后重试", 409);
    }
    const [settings] = await tx
      .insert(userSettings)
      .values({ userId: currentUser.id, ...changes, revision: 1 })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { ...changes, updatedAt: new Date(), revision: sql`${userSettings.revision}+1` },
        setWhere: eq(userSettings.revision, revision),
      })
      .returning();

    if (!settings) return apiError("SETTINGS_CHANGED", "偏好已在其他窗口更新，请刷新后重试", 409);
    return apiSuccess({ ...settings, timeZone: resolveTimeZone(settings.timeZone) }, "个人设置已保存");
  });
}
