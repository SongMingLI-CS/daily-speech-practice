import "server-only";
import { eq, sql } from "drizzle-orm";
import type { Transaction } from "@/db";
import { uploadQuota as quota } from "@/db/schema";

// Call under lockUser, after checking requestId and revision. Reserve only
// when a new authorization can be inserted. Both writes roll back together.
export async function reserveUpload(tx: Transaction, userId: string) {
  const limit = 20;
  const [window] = await tx
    .select({
      used: quota.used,
      seconds: sql<number>`ceil(extract(epoch from ${quota.resetAt}-clock_timestamp()))::int`,
    })
    .from(quota)
    .where(eq(quota.userId, userId))
    .for("update");
  if (window && window.seconds > 0) {
    if (window.used >= limit) return window.seconds;
    await tx
      .update(quota)
      .set({ used: window.used + 1 })
      .where(eq(quota.userId, userId));
  } else {
    const next = { used: 1, resetAt: sql`clock_timestamp()+interval '1 hour'` };
    await tx
      .insert(quota)
      .values({ userId, ...next })
      .onConflictDoUpdate({ target: quota.userId, set: next });
  }
  return 0;
}
