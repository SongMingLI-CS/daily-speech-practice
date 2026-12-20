import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { apiError, apiSuccess } from "@/lib/api-response";
import { processDueJobs } from "@/lib/assessment-runner";
import { practiceMetrics } from "@/lib/practice-metrics";
import { sweepAudio } from "@/lib/audio-cleanup";

export const maxDuration = 300;
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (
    !secret ||
    secret.trim().length < 24 ||
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  ) {
    return apiError("UNAUTHORIZED", "无权访问", 401);
  }
  const [assessment, cleanup] = await Promise.all([processDueJobs(), sweepAudio()]);
  const metrics = await practiceMetrics().catch(() => null);
  return apiSuccess({ assessment, cleanup, metrics });
}
