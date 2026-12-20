import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { providerCalls as calls } from "@/db/schema";
import { readProviderJson } from "@/lib/provider-payload";
import { isServiceEndpoint } from "@/lib/service-endpoint";
import { fetchWithRetry } from "@/lib/http";

type Call = Pick<typeof calls.$inferInsert, "stage" | "operationId" | "model">;

// Never log prompts, audio, account identifiers, service headers or provider bodies.
// Store one row per wire request. Abandoned requests stay "unknown", never "free".
export async function callProvider<T>(
  call: Call,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  validate: (payload: unknown) => T,
) {
  if (!isServiceEndpoint(url)) throw new Error("NOT_CONFIGURED");
  const started = Date.now();
  const [id] = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(80236217)`);
    const limit = Number(process.env.PROVIDER_DAILY_CALLS ?? 1000);
    const [{ used }] = await tx
      .select({ used: sql<number>`count(*)::int` })
      .from(calls)
      .where(sql`${calls.startedAt} >= date_trunc('day', now(), 'UTC')`);
    if (!Number.isSafeInteger(limit) || limit < 1 || used >= limit) throw new Error("DAILY_LIMIT");
    return tx.insert(calls).values(call).returning({ id: calls.id });
  });
  let status = "unknown",
    units: number | null = null;
  try {
    const response = await fetchWithRetry(
      url,
      { ...init, redirect: "error" },
      { timeoutMs, retries: 0 },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      status =
        [408, 425, 429].includes(response.status) || response.status >= 500 ? "temporary" : "rejected";
      throw new Error(status === "temporary" ? "TEMPORARY" : "REJECTED");
    }
    status = "invalid";
    const value = await readProviderJson(response);
    const usage = (value as { usage?: { total_tokens?: number } } | null)?.usage?.total_tokens;
    if (typeof usage === "number" && Number.isSafeInteger(usage) && usage >= 0 && usage < 2_147_483_648)
      units = usage;
    // Only count a response as usable after its stage-specific contract passes.
    const result = validate(value);
    status = "received";
    return result;
  } finally {
    await db
      .update(calls)
      .set({ status, units, elapsedMs: Date.now() - started })
      .where(eq(calls.id, id.id));
  }
}
