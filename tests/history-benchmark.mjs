/** Query-path measurements for one client. No media is transmitted. */
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { client, expect, login } from "./fixture-client.mjs";

function summary(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const quantile = (q) => Number(sorted[Math.ceil(q * sorted.length) - 1].toFixed(2));
  return {
    n: sorted.length,
    medianMs: quantile(0.5),
    maxMs: quantile(1),
    ...(sorted.length >= 60 ? { p95Ms: quantile(0.95) } : {}),
  };
}
export async function benchmark(sql) {
  const c = client();
  const email = randomUUID() + "@local.test",
    password = "Qa67" + randomUUID();
  const { id } = expect(
    await c("auth/register", "POST", { name: "基线样本", email, password }),
    201,
    "register",
  );
  const label = "bench-" + randomUUID();
  let inserted = [];
  const output = (section, measurement) => console.log("MEASURE", section, JSON.stringify(measurement));
  try {
    await login(c, email, password);
    const measure = async (count) => {
      const start = performance.now();
      const result = expect(await c("progress/history"), 200, "history");
      const elapsed = performance.now() - start;
      assert.equal(result.points.length, Math.min(count, 30));
      assert.equal(result.days.length, Math.ceil(count / 3));
      assert.equal(result.stats.totalDays, result.days.length);
      assert(result.days.every((x) => x.score === 82));
      return { elapsed, bytes: Buffer.byteLength(JSON.stringify(result)) };
    };
    const series = [0, 96, 3000];
    for (const count of series) {
      if (count) {
        const entries =
          await sql`insert into exercises(title,content,language,category,date,exercise_index)
          select '基线练习','合成内容','zh',${label},date '2012-03-01'+i/3,10000+i
          from generate_series(${inserted.length}::int,${count - 1}::int) i returning id`;
        const ids = entries.map((r) => r.id);
        inserted = inserted.concat(ids);
        await sql`insert into user_progress(user_id,exercise_id,status,score,score_version,completed_at,practice_day)
          select ${id},id,'completed',82,'coverage-v2',date,date from exercises where id in ${sql(ids)} and category=${label}`;
      }
      const first = await measure(count);
      const rounds = [];
      for (let i = 0; i < 3; i++) {
        const times = [];
        for (let n = 0; n < 5; n++) times.push((await measure(count)).elapsed);
        rounds.push(summary(times));
      }
      output("history", {
        count,
        days: count / 3,
        firstMs: Number(first.elapsed.toFixed(2)),
        dataBytes: first.bytes,
        rounds,
      });
    }
    const page = expect(await c("progress/history"), 200, "first page");
    const sample = async (compact) => {
      const at = performance.now();
      const r = expect(
        await c("progress/history?cursor=" + page.cursor + (compact ? "&view=page" : "")),
        200,
        "next page",
      );
      return { ms: performance.now() - at, size: Buffer.byteLength(JSON.stringify(r)), r };
    };
    for (let i = 1; i <= 3; i++) {
      const full = await sample(false),
        lean = await sample(true);
      assert.deepEqual(lean.r.points, full.r.points);
      assert.equal(lean.r.cursor, full.r.cursor);
      assert(lean.size < full.size);
      output("page", {
        round: i,
        fullBytes: full.size,
        compactBytes: lean.size,
        fullMs: Number(full.ms.toFixed(2)),
        compactMs: Number(lean.ms.toFixed(2)),
      });
    }
    // Synthetic database work only. No generated sessions, IP tricks, or paid load.
    // Each lane runs the same read query through a shared pool of four connections.
    const query = () => sql`select practice_day,count(*)::int as count,
        round(avg(score) filter(where score_version='coverage-v2'),1)::float as score
        from user_progress where user_id=${id} and status='completed' and score is not null
        and practice_day is not null group by practice_day order by practice_day desc`;
    const [{ plan }] = await sql`select pg_relation_size('progress_calendar') as plan`;
    const [row] = await sql`explain(analyze,buffers,format json) ${query()}`;
    const info = row["QUERY PLAN"][0];
    const nodes = [];
    function visit(n) {
      nodes.push({
        kind: n["Node Type"],
        rows: n["Actual Rows"],
        loops: n["Actual Loops"],
        index: n["Index Name"],
      });
      for (const child of n.Plans ?? []) visit(child);
    }
    visit(info.Plan);
    output("aggregate-plan", {
      nodes,
      indexBytes: Number(plan),
      executionMs: info["Execution Time"],
      hits: info.Plan["Shared Hit Blocks"],
      reads: info.Plan["Shared Read Blocks"],
    });
    for (const concurrency of [1, 5, 20]) {
      const lane = async () => {
        const start = performance.now();
        const rows = await query();
        const elapsed = performance.now() - start;
        assert.equal(rows.length, 1000);
        assert(rows.every((r) => r.count === 3 && r.score === 82));
        return elapsed;
      };
      const run = () => Promise.all(Array.from({ length: concurrency }, lane));
      await run();
      for (let i = 0; i < 3; i++) {
        const all = [];
        for (let j = 0; j < 6; j++) all.push(...(await run()));
        output("database", { concurrency, round: i + 1, ...summary(all) });
      }
    }
  } finally {
    expect(await c("account", "DELETE", { email }), 200, "remove benchmark account");
    if (inserted.length)
      await sql`delete from exercises where id in ${sql(inserted)} and category=${label}`;
  }
}
