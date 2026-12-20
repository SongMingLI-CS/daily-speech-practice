/**
 * Create a brand new fixture database on the disposable loopback cluster.
 * Only this invocation's generated database name can be removed on exit.
 */
import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import postgres from "postgres";

const config = new URL(process.env.DATABASE_URL ?? "about:blank");
if (
  process.env.PRACTICE_TEST_DISPOSABLE !== "1" ||
  config.hostname !== "127.0.0.1" ||
  config.username !== "practice_test" ||
  config.port !== "56493" ||
  config.pathname !== "/postgres" ||
  config.search
)
  throw new Error("Only the disposable integration cluster is supported");
const opts = { max: 1, onnotice: () => {}, connect_timeout: 5 };
const root = postgres(config.href, opts);
const dbName = "upgrade_" + randomUUID().replaceAll("-", "");
let test,
  created = false;
try {
  const [{ data_directory }] = await root`show data_directory`;
  assert(data_directory.replaceAll("\\", "/").endsWith("/work/dev/pg"));
  await root`create database ${root(dbName)}`;
  created = true;
  config.pathname = "/" + dbName;
  test = postgres(config.href, opts);
  const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
  async function migrate(entry, interrupt = false) {
    const parts = (await readFile("drizzle/" + entry.tag + ".sql", "utf8")).split(
      "--> statement-breakpoint",
    );
    await test.begin(async (tx) => {
      for (const part of parts) if (part.trim()) await tx.unsafe(part);
      if (interrupt) throw new Error("fixture interruption");
    });
  }
  for (const entry of journal.entries.slice(0, 4)) await migrate(entry);
  const actor = randomUUID();
  await test`insert into users (id,name,email) values (${actor},'fixture','upgrade@local.test')`;
  await test`insert into user_settings(user_id,time_zone) values(${actor},'America/Los_Angeles')`;
  const fixtures = [
    ["completed", 1, "webm"],
    ["failed", 2, "m4a"],
    ["processing", 1, "ogg"],
    ["processing", 3, "webm"],
    ["pending", 0, "m4a"],
    ["pending", 0, "foreign"],
    ["completed", 2, "none"],
    ["completed", 1, "m4a", true],
    ["completed", 1, "none", true],
    ["completed", 1, "webm", false, true],
  ];
  for (const [index, [state, attempts, extension, missingScore, missingDate]] of fixtures.entries()) {
    const [{ id }] =
      await test`insert into exercises(title,content,language,category,date,exercise_index)
      values ('fixture','朗读测试',${index % 2 ? "en" : "zh"},'测试','2026-03-23',${index + 1}) returning id`;
    const key =
      extension === "none"
        ? null
        : "audio/" +
          (extension === "foreign" ? randomUUID() : actor) +
          "/" +
          id +
          "/" +
          randomUUID() +
          "." +
          (extension === "foreign" ? "webm" : extension);
    await test`insert into user_progress(user_id,exercise_id,status,score,completed_at,started_at,audio_key,audio_duration_ms,attempts)
      values(${actor},${id},${state},${state === "completed" && !missingScore ? 83 : null},${state === "completed" && !missingDate ? "2026-03-24T00:10:00Z" : null},null,${key},3200,${attempts})`;
  }
  assert.equal(journal.entries[4].tag, "0004_reliable_practice");
  await assert.rejects(migrate(journal.entries[4], true), /fixture interruption/);
  const [rollback] =
    await test`select to_regclass('public.audio_uploads') as uploads, count(*)::int as n from user_progress`;
  assert.equal(rollback.uploads, null);
  assert.equal(rollback.n, fixtures.length);
  assert.equal(journal.entries[5].tag, "0005_decoded_duration");
  assert.equal(journal.entries[6].tag, "0006_upload_quota");
  for (const entry of journal.entries.slice(4)) await migrate(entry);
  assert.equal((await test`select user_id from upload_quota`).length, 0);
  const rows = await test`select p.status,p.score,p.score_version,p.practice_day::text,p.submitted_zone,
    p.effective_upload_id is not null as effective,p.started_at,a.state,a.media_type,a.attempts,
    a.practice_day::text as attempt_day,a.next_run_at<=now() as due
    from user_progress p left join audio_uploads a on p.active_upload_id=a.id order by p.exercise_id`;
  assert.equal(rows.length, fixtures.length);
  assert.deepEqual(
    rows.map((row) => row.state),
    ["completed", "failed", "pending", "failed", "pending", null, null, "failed", null, "completed"],
  );
  assert.deepEqual(
    rows.map((row) => row.status),
    [
      "completed",
      "failed",
      "pending",
      "failed",
      "pending",
      "failed",
      "completed",
      "failed",
      "failed",
      "completed",
    ],
  );
  assert.equal(rows[0].practice_day, "2026-03-23");
  assert.equal(rows[0].submitted_zone, "America/Los_Angeles");
  assert.equal(rows[0].score, 83);
  assert.equal(rows[0].score_version, "legacy");
  assert(rows[0].effective);
  assert.equal(rows[6].score, 83);
  assert(!rows[6].effective);
  for (const row of rows.slice(7, 9)) {
    assert.equal(row.practice_day, null);
    assert(!row.effective);
  }
  assert.equal(rows[9].submitted_zone, "legacy-estimate");
  assert.equal(rows[9].practice_day, "2026-03-23");
  assert.equal(rows[1].media_type, "audio/mp4");
  assert.equal(rows[2].media_type, "audio/ogg");
  assert.equal(rows[2].attempts, 1);
  assert(rows[2].due);
  assert.equal(rows[2].attempt_day, "2026-03-23");
  assert(rows.every((row) => row.started_at === null));
  const [versions] =
    await test`select u.session_version,s.revision from users u join user_settings s on u.id=s.user_id`;
  assert.equal(versions.session_version, 1);
  assert.equal(versions.revision, 0);
  await assert.rejects(test`update audio_uploads set state='processing' where state='pending'`, {
    code: "23514",
  });
  await assert.rejects(test`update audio_uploads set decoded_duration_ms=180001`, { code: "23514" });
  console.log(
    "PASS 0000..0003 -> 0006, rollback + restart, ten legacy fixtures, missing scores/dates, timezone, ownership, attempts, lease + duration constraints",
  );
} catch (err) {
  console.error(
    "Migration test failed",
    err.code ?? "unknown",
    err.stack?.match(/upgrade.mjs:\d+:\d+/)?.[0] ?? "",
  );
  process.exitCode = 1;
} finally {
  if (test) await test.end();
  if (created) await root`drop database ${root(dbName)}`;
  await root.end();
}
