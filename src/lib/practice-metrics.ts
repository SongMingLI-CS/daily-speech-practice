import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { audioUploads as a, cleanupJobs as c, providerCalls as calls } from "@/db/schema";

// Scheduler-only snapshot. Do not include operation IDs, paths or content.
// 'unknown' is a reserved call without a confirmed response, never a zero cost.
export async function practiceMetrics() {
  const [[queue], [storage], providers] = await Promise.all([
    db
      .select({
        pending: sql<number>`count(*) filter(where state='pending')::int`,
        pendingDue: sql<number>`count(*) filter(where state='pending' and next_run_at<=now())::int`,
        processing: sql<number>`count(*) filter(where state='processing')::int`,
        expiredLeases: sql<number>`count(*) filter(where state='processing' and lease_until<=now())::int`,
        failed: sql<number>`count(*) filter(where state='failed')::int`,
        oldestPendingSeconds: sql<
          number | null
        >`floor(extract(epoch from now()-min(submitted_at) filter(where state='pending')))::int`,
      })
      .from(a)
      .where(sql`state in ('pending','processing','failed')`),
    db
      .select({
        cleanupCount: sql<number>`count(*)::int`,
        cleanupRetry: sql<number>`count(*) filter(where attempts>0)::int`,
        cleanupDue: sql<number>`count(*) filter(where next_run_at<=now() and (lease_until is null or lease_until<=now()))::int`,
        cleanupMaxAttempts: sql<number>`coalesce(max(attempts),0)::int`,
      })
      .from(c),
    db
      .select({
        stage: calls.stage,
        requests: sql<number>`count(*)::int`,
        operations: sql<number>`count(distinct operation_id)::int`,
        received: sql<number>`count(*) filter(where status='received')::int`,
        unknown: sql<number>`count(*) filter(where status='unknown')::int`,
        errors: sql<number>`count(*) filter(where status not in ('unknown','received'))::int`,
        unitsReported: sql<number>`count(units)::int`,
        totalReportedTokens: sql<number | null>`sum(units)::float`,
        p95ElapsedMs: sql<number | null>`percentile_disc(0.95) within group(order by elapsed_ms)`,
      })
      .from(calls)
      .where(sql`started_at >= date_trunc('day', now(), 'UTC')`)
      .groupBy(calls.stage),
  ]);
  return { queue: { ...queue, ...storage }, providers, period: "utc-today" };
}
