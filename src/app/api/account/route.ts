import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { erasePractice } from "@/lib/audio-cleanup";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";

const nameSchema = z.object({
  name: z.string().trim().min(1, "昵称不能为空").max(40, "昵称最多 40 个字符"),
});

const deleteSchema = z.object({
  email: z.string().trim().toLowerCase().email("请输入正确的邮箱"),
});

export async function PATCH(request: NextRequest) {
  const currentUser = await getCurrentUser();
  if (!currentUser) return apiError("UNAUTHORIZED", "请先登录", 401);

  const limited = await getRateLimitResponse("settings", currentUser.id, "请求过于频繁，请稍后再试");
  if (limited) return limited;

  const parsed = nameSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "昵称格式不正确", 400);
  }

  const [updated] = await db
    .update(users)
    .set({ name: parsed.data.name, updatedAt: new Date() })
    .where(and(eq(users.id, currentUser.id), eq(users.sessionVersion, currentUser.sessionVersion)))
    .returning({ id: users.id });
  if (!updated) return apiError("UNAUTHORIZED", "请重新登录", 401);

  return apiSuccess({ name: parsed.data.name }, "昵称已更新");
}

export async function DELETE(request: NextRequest) {
  const currentUser = await getCurrentUser();
  if (!currentUser) return apiError("UNAUTHORIZED", "请先登录", 401);

  const limited = await getRateLimitResponse(
    "settings",
    currentUser.id,
    "删除请求过于频繁，请稍后再试",
  );
  if (limited) return limited;

  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "请填写用于确认的邮箱", 400);
  }
  if (parsed.data.email !== currentUser.email) {
    return apiError("CONFIRMATION_MISMATCH", "确认邮箱与登录邮箱不一致", 400);
  }

  if (Date.now() - currentUser.authenticatedAt > 10 * 60_000) {
    return apiError("SIGN_IN_AGAIN", "请重新登录，并在 10 分钟内确认删除", 403);
  }
  if (!(await erasePractice(currentUser))) return apiError("UNAUTHORIZED", "请重新登录", 401);
  return apiSuccess({ deleted: true }, "账号已删除，音频将在后台清理");
}
