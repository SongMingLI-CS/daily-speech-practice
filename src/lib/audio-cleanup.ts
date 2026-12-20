import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, type Transaction } from "@/db";
import {
  audioUploads as a,
  cleanupJobs as c,
  userProgress as p,
  users,
  type Upload,
  type UserProgress,
} from "@/db/schema";
import { deleteAudioObject } from "@/lib/audio-store";
import { ownedKey } from "@/lib/upload-validation";

type Subject = { id: string; sessionVersion: number };
export async function lockUser(tx: Transaction, user: Subject) {
  const [live] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, user.id), eq(users.sessionVersion, user.sessionVersion)))
    .for("update");
  return !!live;
}
export async function enqueue(
  tx: Transaction,
  rows: Pick<Upload, "objectKey" | "backend">[],
  reason: string,
  delayed = false,
) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 500) {
    await tx
      .insert(c)
      .values(
        rows.slice(i, i + 500).map(({ objectKey, backend }) => ({
          objectKey,
          backend,
          reason,
          nextRunAt: delayed ? sql`now() + interval '5 minutes'` : sql`now()`,
        })),
      )
      .onConflictDoNothing();
  }
}

/** Cancel just the unfinished upload. The previous effective result stays live. */
export async function cancelAttempt(user: Subject, exerciseId: number, attemptId: string) {
  return db.transaction(async (tx) => {
    if (!(await lockUser(tx, user))) return false;
    const [job] = await tx
      .select()
      .from(a)
      .where(and(eq(a.userId, user.id), eq(a.exerciseId, exerciseId), eq(a.id, attemptId)))
      .for("update");
    if (!job || !["pending", "processing", "failed", "retired"].includes(job.state)) return false;
    const [current] = await tx
      .select()
      .from(p)
      .where(and(eq(p.userId, user.id), eq(p.exerciseId, exerciseId), eq(p.activeUploadId, attemptId)))
      .for("update");
    if (!current || current.effectiveUploadId === attemptId) return false;
    await tx
      .update(a)
      .set({ state: "retired", leaseId: null, leaseUntil: null, errorCode: "CANCELED" })
      .where(eq(a.id, attemptId));
    if (current.status === "completed" && current.score !== null) {
      await tx
        .update(p)
        .set({ activeUploadId: current.effectiveUploadId, revision: sql`${p.revision}+1` })
        .where(eq(p.id, current.id));
    } else {
      await tx.delete(p).where(eq(p.id, current.id));
    }
    await enqueue(tx, [job], "canceled");
    return true;
  });
}

export function progressVersion(
  row: Pick<UserProgress, "id" | "revision" | "activeUploadId" | "effectiveUploadId">,
) {
  return [row.id, row.revision, row.activeUploadId ?? "-", row.effectiveUploadId ?? "-"].join(".");
}

// User row -> uploads -> progress is the lock order for confirmation and erasure.
export async function erasePractice(user: Subject, exerciseId?: number, expectedVersion?: string) {
  return db.transaction(async (tx) => {
    if (!(await lockUser(tx, user))) return false;
    // All writers of the active/effective pointers hold the user lock.
    // A newer submission, a publication or a deleted and recreated row makes
    // a confirmation dialog in another tab stale.
    if (exerciseId !== undefined) {
      const [current] = await tx
        .select()
        .from(p)
        .where(and(eq(p.userId, user.id), eq(p.exerciseId, exerciseId)));
      if (!current || progressVersion(current) !== expectedVersion) return false;
    }
    const uploads = await tx
      .delete(a)
      .where(and(eq(a.userId, user.id), exerciseId ? eq(a.exerciseId, exerciseId) : undefined))
      .returning();
    const rows = await tx
      .delete(p)
      .where(and(eq(p.userId, user.id), exerciseId ? eq(p.exerciseId, exerciseId) : undefined))
      .returning({ key: p.audioKey, exerciseId: p.exerciseId });
    const reason = exerciseId ? "exercise" : "account";
    const safe = uploads.filter((u) => ownedKey(u.objectKey, user.id, u.exerciseId));
    await enqueue(
      tx,
      safe.filter((u) => u.state === "writing"),
      reason,
      true,
    );
    await enqueue(
      tx,
      safe.filter((u) => u.state !== "writing"),
      reason,
    );
    const known = new Set(safe.map((u) => u.objectKey));
    await enqueue(
      tx,
      rows.flatMap((r) =>
        r.key && !known.has(r.key) && ownedKey(r.key, user.id, r.exerciseId)
          ? [{ objectKey: r.key, backend: "legacy" as const }]
          : [],
      ),
      reason,
    );
    if (!exerciseId) await tx.delete(users).where(eq(users.id, user.id));
    return true;
  });
}

const due = and(lte(c.nextRunAt, sql`now()`), or(isNull(c.leaseUntil), lte(c.leaseUntil, sql`now()`)));
export async function sweepAudio(limit = 10) {
  if (process.env.PRACTICE_CLEANUP === "0")
    return { paused: true, retired: 0, cleaned: 0, remainingInBatch: 0 };
  const retired = await db.transaction(async (tx) => {
    const ids = await tx
      .select({ id: a.id })
      .from(a)
      .where(
        or(
          and(inArray(a.state, ["issued", "writing", "uploaded"]), lte(a.expiresAt, sql`now()`)),
          and(eq(a.state, "failed"), lte(a.submittedAt, sql`now() - interval '7 days'`)),
        ),
      )
      .orderBy(asc(a.expiresAt))
      .limit(100)
      .for("update", { skipLocked: true });
    if (!ids.length) return 0;
    const stale = await tx
      .update(a)
      .set({ state: "retired", errorCode: "EXPIRED" })
      .where(
        inArray(
          a.id,
          ids.map((r) => r.id),
        ),
      )
      .returning();
    await enqueue(tx, stale, "expired", true);
    return stale.length;
  });
  const jobs = await db
    .select({ id: c.id })
    .from(c)
    .where(due)
    .orderBy(asc(c.nextRunAt), asc(c.id))
    .limit(limit);
  let cleaned = 0;
  await Promise.all(
    jobs.map(async (job) => {
      const leaseId = randomUUID();
      const [owned] = await db
        .update(c)
        .set({ leaseId, leaseUntil: sql`now() + interval '1 minute'`, attempts: sql`${c.attempts}+1` })
        .where(and(eq(c.id, job.id), due))
        .returning();
      if (!owned) return;
      const guard = and(eq(c.id, job.id), eq(c.leaseId, leaseId));
      try {
        const [visible] = await db
          .select({ id: p.id })
          .from(p)
          .where(
            and(
              eq(p.audioKey, owned.objectKey),
              eq(p.status, "completed"),
              sql`${p.score} is not null`,
            ),
          )
          .limit(1);
        if (visible) throw new Error("ACTIVE_RESULT");
        await deleteAudioObject(owned);
        await db.delete(c).where(guard);
        cleaned++;
      } catch {
        await db
          .update(c)
          .set({
            leaseId: null,
            leaseUntil: null,
            nextRunAt: sql`now() + ${Math.min(86400, 30 * 2 ** Math.min(12, owned.attempts))} * interval '1 second'`,
          })
          .where(guard);
      }
    }),
  );
  return { retired, cleaned, remainingInBatch: jobs.length - cleaned };
}
