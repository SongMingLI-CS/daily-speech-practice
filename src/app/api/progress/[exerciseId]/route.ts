import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/auth";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { apiError, apiSuccess } from "@/lib/api-response";
import { erasePractice } from "@/lib/audio-cleanup";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ exerciseId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("audio", user.id, "删除请求太频繁");
  if (limited) return limited;
  const exerciseId = Number((await context.params).exerciseId);
  if (!Number.isSafeInteger(exerciseId) || exerciseId > 2147483647 || exerciseId < 1)
    return apiError("INVALID_ID", "练习编号无效", 400);
  const condition = request.headers.get("if-match");
  if (!condition || condition.length > 120)
    return apiError("CONFIRM_REQUIRED", "请重新打开记录再确认删除", 428);
  if (!(await erasePractice(user, exerciseId, condition)))
    return apiError("RECORD_CHANGED", "记录可能已更新或删除，请关闭后刷新确认", 412);
  return apiSuccess({ exerciseId }, "记录已移除，音频将在后台清理");
}
