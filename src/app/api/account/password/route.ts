import { and, eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { passwordSchema } from "@/lib/auth-validation";

import { hash, compare } from "bcryptjs";

import { getCurrentUser } from "@/auth";
import { db } from "@/db";
import { userCredentials, users } from "@/db/schema";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";

export async function POST(request: NextRequest) {
  const currentUser = await getCurrentUser();
  if (!currentUser) return apiError("UNAUTHORIZED", "请先登录", 401);

  const limited = await getRateLimitResponse("settings", currentUser.id, "请求过于频繁，请稍后再试");
  if (limited) return limited;

  const parsed = passwordSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "密码格式不正确", 400);
  }

  const [credential] = await db
    .select({ passwordHash: userCredentials.passwordHash })
    .from(userCredentials)
    .where(eq(userCredentials.userId, currentUser.id))
    .limit(1);
  if (!credential) {
    return apiError("NO_PASSWORD_SET", "该账号通过第三方登录，未设置密码", 400);
  }

  if (!(await compare(parsed.data.currentPassword, credential.passwordHash))) {
    return apiError("CURRENT_PASSWORD_WRONG", "当前密码不正确", 400);
  }

  const passwordHash = await hash(parsed.data.newPassword, 12);
  const updated = await db.transaction(async (tx) => {
    const [live] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, currentUser.id), eq(users.sessionVersion, currentUser.sessionVersion)))
      .for("update");
    if (!live) return false;
    const [changed] = await tx
      .update(userCredentials)
      .set({ passwordHash, updatedAt: new Date() })
      .where(
        and(
          eq(userCredentials.userId, currentUser.id),
          eq(userCredentials.passwordHash, credential.passwordHash),
        ),
      )
      .returning({ id: userCredentials.userId });
    if (!changed) return false;
    await tx
      .update(users)
      .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
      .where(eq(users.id, currentUser.id));
    return true;
  });
  if (!updated) return apiError("CREDENTIAL_CHANGED", "登录信息已变更，请重新登录", 409);
  return apiSuccess({ updated: true, signInRequired: true }, "密码已更新，请重新登录");
}
