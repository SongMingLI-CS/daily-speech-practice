import { after, NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/auth";
import { apiError, apiSuccess } from "@/lib/api-response";
import { getRateLimitResponse } from "@/lib/api-rate-limit";
import { cancelAttempt } from "@/lib/audio-cleanup";
import { claim, execute, getAssessment } from "@/lib/assessment-runner";

export const maxDuration = 300;
const id = z.number().int().positive().max(2147483647);
const attempt = z.object({ exerciseId: id, attemptId: z.uuid() }).strict();
export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("assessment", user.id, "请求太频繁，请稍后再试");
  if (limited) return limited;
  const body = attempt.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError("INVALID_ID", "请选择要重试的录音", 400);
  const { exerciseId, attemptId } = body.data;
  const status = await getAssessment(user.id, exerciseId);
  if (!status || status.attemptId !== attemptId)
    return apiError("STALE_ATTEMPT", "这次尝试已失效，请刷新", 409);
  if (process.env.PRACTICE_RUN_ASSESSMENTS === "0")
    return apiError("ASSESSMENT_PAUSED", "评分暂时暂停，本次录音已保留", 503);
  if (status.retryable || status.status === "pending") {
    const job = await claim(attemptId, !!status.retryable);
    if (job)
      after(async () => {
        await execute(job);
      });
  }
  return apiSuccess(await getAssessment(user.id, exerciseId));
}

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("assessmentStatus", user.id, "请求太频繁，请稍后再试");
  if (limited) return limited;
  const exerciseId = id.safeParse(Number(request.nextUrl.searchParams.get("exerciseId")));
  if (!exerciseId.success) return apiError("INVALID_ID", "练习编号无效", 400);
  const status = await getAssessment(user.id, exerciseId.data);
  if (!status) return apiError("NOT_FOUND", "尚无评分记录", 404);
  return apiSuccess(status);
}

export async function DELETE(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError("UNAUTHORIZED", "请先登录", 401);
  const limited = await getRateLimitResponse("assessment", user.id, "操作过于频繁，请稍后再试");
  if (limited) return limited;
  const body = attempt.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError("INVALID_ID", "请选择要撤回的录音", 400);
  const { exerciseId, attemptId } = body.data;
  if (!(await cancelAttempt(user, exerciseId, attemptId)))
    return apiError("STALE_ATTEMPT", "状态已更新，请刷新查看结果", 409);
  return apiSuccess({ status: await getAssessment(user.id, exerciseId) }, "已撤回，录音将在后台清理");
}
