import "server-only";

import { isServiceEndpoint } from "./service-endpoint";
import { isIP } from "node:net";
import { createHmac } from "node:crypto";
import { LocalWindows } from "./rate-window";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import type { NextRequest } from "next/server";

export type RateLimitPolicy =
  | "login"
  | "register"
  | "generate"
  | "exercisesToday"
  | "upload"
  | "uploadBody"
  | "confirm"
  | "assessment"
  | "audio"
  | "checkin"
  | "settings"
  | "assessmentStatus"
  | "history";

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
}

const POLICY_CONFIG: Record<
  RateLimitPolicy,
  { requests: number; windowMs: number; duration: "1 m" | "15 m" | "1 h" }
> = {
  login: { requests: 10, windowMs: 15 * 60_000, duration: "15 m" },
  register: { requests: 5, windowMs: 60 * 60_000, duration: "1 h" },
  generate: { requests: 10, windowMs: 60 * 60_000, duration: "1 h" },
  exercisesToday: { requests: 240, windowMs: 60 * 60_000, duration: "1 h" },
  // Reserve recording slots separately in the same DB transaction as
  // authorization. A transport replay still consumes this request budget.
  upload: { requests: 60, windowMs: 60 * 60_000, duration: "1 h" },
  uploadBody: { requests: 40, windowMs: 60 * 60_000, duration: "1 h" },
  confirm: { requests: 60, windowMs: 60 * 60_000, duration: "1 h" },
  assessment: { requests: 30, windowMs: 60 * 60_000, duration: "1 h" },
  assessmentStatus: { requests: 3_000, windowMs: 60 * 60_000, duration: "1 h" },
  audio: { requests: 120, windowMs: 60 * 60_000, duration: "1 h" },
  checkin: { requests: 60, windowMs: 60_000, duration: "1 m" },
  settings: { requests: 30, windowMs: 60_000, duration: "1 m" },
  history: { requests: 60, windowMs: 60 * 60_000, duration: "1 h" },
};

const distributedLimiters = new Map<RateLimitPolicy, Ratelimit>();
const localWindows = new LocalWindows();
let warnedAboutLocalFallback = false;

export class RateLimitConfigurationError extends Error {
  constructor() {
    super("Upstash Redis environment variables are not configured");
    this.name = "RateLimitConfigurationError";
  }
}

function hasUsableUpstashCredentials(): boolean {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return false;
  const combined = `${url} ${token}`;
  // 跳过 .env.example 复制来的占位值，避免把它们当成真实配置去请求
  if (/replace|your-instance|your-account|example|xxx/i.test(combined)) return false;
  return isServiceEndpoint(url);
}

function getDistributedLimiter(policy: RateLimitPolicy): Ratelimit | null {
  if (!hasUsableUpstashCredentials()) return null;

  const url = process.env.UPSTASH_REDIS_REST_URL!;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!;

  const cached = distributedLimiters.get(policy);
  if (cached) return cached;

  const config = POLICY_CONFIG[policy];
  const limiter = new Ratelimit({
    redis: new Redis({ url, token }),
    limiter: Ratelimit.slidingWindow(config.requests, config.duration),
    analytics: false,
    timeout: 5000,
    prefix: `daily-speech:${policy}`,
  });
  distributedLimiters.set(policy, limiter);
  return limiter;
}

function checkLocalLimit(policy: RateLimitPolicy, identifier: string): RateLimitResult {
  if (!warnedAboutLocalFallback) {
    console.warn("[rate-limit] Using single-process in-memory rate limiter");
    warnedAboutLocalFallback = true;
  }

  const config = POLICY_CONFIG[policy];
  return localWindows.consume(policy + ":" + identifier, config.requests, config.windowMs, Date.now());
}

/**
 * 生产环境默认要求分布式限流（Upstash），避免多实例下限额被放大。
 * 单实例自托管部署可显式设置 RATE_LIMIT_ALLOW_IN_MEMORY=1 启用进程内限流。
 */
function isInMemoryLimiterAllowed(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.RATE_LIMIT_ALLOW_IN_MEMORY === "1";
}

export async function checkRateLimit(
  policy: RateLimitPolicy,
  identifier: string,
): Promise<RateLimitResult> {
  const limiter = getDistributedLimiter(policy);
  if (limiter) {
    // Never include the account ID or the request IP in remote keys.
    const secret = process.env.NEXTAUTH_SECRET;
    if (!secret) throw new RateLimitConfigurationError();
    const key = createHmac("sha256", secret)
      .update(policy + ":" + identifier)
      .digest("hex");
    const result = await limiter.limit(key);
    // The SDK's default response to a timeout has success=true.
    if (result.reason === "timeout" || typeof result.success !== "boolean")
      throw new Error("LIMIT_UNAVAILABLE");
    return result;
  }
  if (!isInMemoryLimiterAllowed()) {
    throw new RateLimitConfigurationError();
  }
  return checkLocalLimit(policy, identifier);
}

export function getClientIp(request: NextRequest): string {
  // Only opt in behind a proxy that overwrites forwarded client headers.
  if (process.env.PRACTICE_TRUST_PROXY !== "1") return "unknown";
  const forwarded = request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim();
  return ip && isIP(ip) ? ip : "unknown";
}

export function getRateLimitHeaders(result: RateLimitResult): HeadersInit {
  const retryAfter = Math.max(1, Math.ceil((result.reset - Date.now()) / 1000));
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.reset / 1000)),
    ...(result.success ? {} : { "Retry-After": String(retryAfter) }),
  };
}
