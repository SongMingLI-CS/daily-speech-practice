/**
 * Isolation checks plus repeatable recovery drills. Run in a disposable build
 * directory only. Child services bind to 127.0.0.1 and never inherit API keys.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { strict as assert } from "node:assert";
import { base, client, expect, login, tone, until } from "./fixture-client.mjs";
import { benchmark } from "./history-benchmark.mjs";
import { recoveryDrill } from "./recovery.mjs";

const config = new URL(process.env.DATABASE_URL ?? "about:blank");
if (
  process.env.PRACTICE_TEST_DISPOSABLE !== "1" ||
  config.hostname !== "127.0.0.1" ||
  config.username !== "practice_test" ||
  config.port !== "56493" ||
  config.pathname !== "/postgres" ||
  config.search ||
  !["postgres:", "postgresql:"].includes(config.protocol) ||
  !process.cwd().replaceAll("\\", "/").endsWith("/work/dev/site") ||
  (await readdir(".")).some((x) => /^\.env(?:$|\.)/.test(x) && x !== ".env.example")
)
  throw new Error("Needs a fresh build under work/dev/site and a disposable loopback cluster.");
const sql = postgres(config.href, { max: 4, connect_timeout: 6, onnotice: () => {} });
const env = Object.fromEntries(
  [
    "PATH",
    "SystemRoot",
    "windir",
    "PATHEXT",
    "COMSPEC",
    "HOME",
    "USERPROFILE",
    "TMP",
    "TEMP",
    "JAVA_HOME",
    "PRACTICE_FFMPEG",
    "PLAYWRIGHT_BROWSERS_PATH",
    "PRACTICE_QA_OUTPUT",
    "PRACTICE_AXE_JS",
  ]
    .map((k) => [k, process.env[k]])
    .filter(([, v]) => v),
);
Object.assign(env, {
  DATABASE_URL: config.href,
  NEXTAUTH_URL: base,
  NEXT_TELEMETRY_DISABLED: "1",
  NODE_ENV: "production",
  NEXTAUTH_SECRET: randomUUID() + randomUUID(),
  CRON_SECRET: randomUUID(),
  PRACTICE_TEST_DISPOSABLE: "1",
  PYTHONUTF8: "1",
  PYTHONDONTWRITEBYTECODE: "1",
  RATE_LIMIT_ALLOW_IN_MEMORY: "1",
  AUDIO_LOCAL_PERSISTENT: "1",
  DB_POOL_SIZE: "4",
  OPENAI_TRANSCRIPTION_BASE_URL: "http://127.0.0.1:33672/v1",
  TRANSCRIPTION_API_KEY: "synthetic-server",
  OPENAI_TRANSCRIPTION_MODEL: "fixture",
  ENABLE_TEXT_COACH: "0",
  ENABLE_AI_MATERIAL: "0",
  AWS_EC2_METADATA_DISABLED: "true",
  PROVIDER_DAILY_CALLS: "5000",
});
const objectEnv = {
  R2_ENDPOINT: "http://127.0.0.1:33673",
  R2_ACCESS_KEY_ID: "test-local",
  R2_SECRET_ACCESS_KEY: "test-local",
  R2_BUCKET_NAME: "practice-fixture",
  PRACTICE_FIXTURE_BACKEND: "r2",
};
let host,
  provider,
  step = "preflight";
async function stop() {
  if (!host) return;
  const proc = host;
  host = null;
  if (proc.exitCode === null && proc.signalCode === null) {
    const pending = once(proc, "exit");
    proc.kill();
    const timeout = setTimeout(() => proc.kill("SIGKILL"), 6000);
    try {
      await pending;
    } finally {
      clearTimeout(timeout);
    }
  }
}
function tick(message) {
  console.log("PASS", message);
}
async function start(extra = {}) {
  await stop();
  // Detect an existing listener before spawning. The parent never terminates a
  // process that it didn't create.
  const check = createServer();
  await new Promise((ok, fail) => {
    check.once("error", fail);
    check.listen(33671, "127.0.0.1", () => check.close(ok));
  });
  host = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "33671"],
    { env: { ...env, ...extra }, stdio: "ignore", windowsHide: true },
  );
  let alive = false;
  for (let n = 0; n < 100; n++) {
    if (host.exitCode !== null) break;
    await delay(150);
    try {
      const response = await fetch(base + "/api/auth/csrf", {
        signal: AbortSignal.timeout(2500),
        redirect: "error",
      });
      if (response.ok) {
        alive = true;
        break;
      }
    } catch {
      /* Wait for bind */
    }
  }
  assert(alive);
}
async function run(binary, args, extra = {}) {
  const proc = spawn(binary, args, {
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...env, ...extra },
    windowsHide: true,
  });
  const [code] = await once(proc, "exit");
  assert.equal(code, 0);
}
async function exerciseSwitches() {
  let hits = 0;
  const c = client();
  const cron = async () =>
    expect(
      await c("cron/assessments", "GET", undefined, { authorization: "Bearer " + env.CRON_SECRET }),
      200,
      "cron",
    );
  provider = createServer(async (req, res) => {
    for await (const data of req) void data;
    hits++;
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        text: "Today we read aloud and take a moment to listen.",
        usage: { total_tokens: 4 },
      }),
    );
  });
  await new Promise((ok, fail) => {
    provider.once("error", fail);
    provider.listen(33672, "127.0.0.1", ok);
  });
  const email = randomUUID() + "@local.test",
    password = "Qa5" + randomUUID();
  step = "frozen";
  await start({ PRACTICE_RUN_ASSESSMENTS: "0", PRACTICE_CLEANUP: "0" });
  const stopped = await cron();
  assert(stopped.cleanup.paused && stopped.assessment.paused);
  const { id } = expect(
    await c("auth/register", "POST", { name: "开关检查", email, password }),
    201,
    "register",
  );
  await login(c, email, password);
  const prefs = expect(await c("settings"), 200, "settings");
  const tz = expect(
    await c("settings", "PATCH", { timeZone: "Pacific/Kiritimati", revision: prefs.revision }),
    200,
    "time zone",
  );
  const plan = expect(
    await c("exercises/generate", "POST", { language: "en", count: 3 }),
    200,
    "material",
  );
  const exerciseId = plan.exercises[0].id;
  const audio = tone();
  const body = {
    exerciseId,
    requestId: randomUUID(),
    revision: 0,
    contentType: "audio/webm",
    sizeBytes: audio.length,
  };
  const grant = () => c("uploads/audio", "POST", body);
  assert.equal((await grant()).code, "ASSESSMENT_PAUSED");
  assert.equal(hits, 0);
  tick("schedulers and new audio paused, preferences and lessons still available");
  step = "storage";
  await start({ AUDIO_LOCAL_PERSISTENT: "0" });
  assert.equal((await grant()).code, "STORAGE_OFFLINE");
  await start({ PRACTICE_ACCEPT_UPLOADS: "0" });
  assert.equal((await grant()).code, "ASSESSMENT_PAUSED");
  assert.equal(hits, 0);
  tick("non-persistent storage and upload pause refuse new grants");
  await start({ OPENAI_TRANSCRIPTION_BASE_URL: "http://media.invalid/v1" });
  assert.equal((await grant()).code, "TRANSCRIPTION_OFFLINE");
  assert.equal(hits, 0);
  tick("insecure transcription address refuses the grant before consuming a slot");
  step = "budget";
  await start({ PROVIDER_DAILY_CALLS: "0" });
  const { uploadId } = expect(await grant(), 200, "grant");
  expect(
    await c("uploads/audio/body", "POST", audio, {
      "x-upload-id": uploadId,
      "content-type": "audio/webm",
    }),
    200,
    "write",
  );
  expect(await c("uploads/audio", "PATCH", { exerciseId, uploadId, durationMs: 2000 }), 202, "confirm");
  const read = async () => expect(await c("assessments?exerciseId=" + exerciseId), 200, "status");
  const failed = await until(async () => {
    const r = await read();
    return r.status === "failed" ? r : null;
  }, "budget");
  assert.equal(failed.errorCode, "DAILY_LIMIT");
  assert.equal(hits, 0);
  assert(failed.retryable);
  const [{ zone, day, correct }] = await sql`select submitted_zone as zone,practice_day::text as day,
    practice_day=(submitted_at at time zone submitted_zone)::date as correct from audio_uploads where id=${uploadId}`;
  assert.equal(zone, "Pacific/Kiritimati");
  assert(correct);
  const [{ total }] =
    await sql`select count(*)::int total from provider_calls where operation_id=${uploadId}`;
  assert.equal(total, 0);
  tick("zero daily allowance blocks provider and ledger rows without deleting the take");
  step = "recovery";
  await start({ PRACTICE_ACCEPT_UPLOADS: "0", PRACTICE_CLEANUP: "0" });
  expect(
    await c("settings", "PATCH", { timeZone: "Pacific/Honolulu", revision: tz.revision }),
    200,
    "zone after confirmation",
  );
  expect(await c("assessments", "POST", { exerciseId, attemptId: uploadId }), 200, "retry");
  const done = await until(async () => {
    const r = await read();
    if (r.status === "failed") throw new Error("retry rejected: " + r.errorCode);
    return r.status === "completed" ? r : null;
  }, "retry");
  assert.equal(done.assessment.practiceDay, day);
  assert.equal(hits, 1);
  const receipt = expect(await grant(), 200, "replay while frozen");
  assert.equal(receipt.confirmed, true);
  assert.equal(receipt.uploadId, uploadId);
  assert.equal(
    (await c("uploads/audio", "POST", { ...body, revision: 1, requestId: randomUUID() })).code,
    "ASSESSMENT_PAUSED",
  );
  assert.equal((await sql`select used from upload_quota where user_id=${id}`)[0].used, 1);
  tick("confirmed receipt survives a pause without spending another recording slot");
  tick("existing work can be resumed with new grants disabled, date survives a 24-hour zone shift");
  let snapshot;
  if (process.env.PRACTICE_FRESH_RESTORE === "1") {
    step = "backup-live";
    await stop();
    snapshot = await recoveryDrill(sql, config, {
      id,
      uploadId,
      exerciseId,
      day,
      audio,
      score: done.assessment.overallScore,
    });
    await start({ PRACTICE_RUN_ASSESSMENTS: "0", PRACTICE_CLEANUP: "0" });
  }
  step = "cleanup";
  expect(await c("account", "DELETE", { email }), 200, "delete");
  assert((await cron()).cleanup.paused);
  const remaining = async () =>
    Number(
      (await sql`select count(*) n from cleanup_jobs where object_key like ${"audio/" + id + "/%"}`)[0]
        .n,
    );
  assert.equal(await remaining(), 1);
  assert.equal((await sql`select used from upload_quota where user_id=${id}`).length, 0);
  expect(await c("settings"), 401, "revoked");
  if (snapshot) {
    step = "backup-revoked";
    await stop();
    await snapshot.checkRevoked();
  }
  await start({ PRACTICE_RUN_ASSESSMENTS: "0" });
  for (let i = 0; i < 6 && (await remaining()); i++) await cron();
  assert.equal(await remaining(), 0);
  if (snapshot) await snapshot.checkPurged();
  tick("revocation is immediate while physical deletion is paused; resume drains the queue");
  provider.closeAllConnections();
  await new Promise((ok) => provider.close(ok));
  provider = null;
}

async function exerciseGeneration() {
  // No shared exercises are removed. Start with a database created for this run.
  const name = "material_" + randomUUID().replaceAll("-", "");
  const uri = new URL(config.href);
  uri.pathname = "/" + name;
  await sql`create database ${sql(name)}`;
  const sandbox = postgres(uri.href, { max: 2, connect_timeout: 6, onnotice: () => {} });
  try {
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    for (const entry of journal.entries) {
      const migration = await readFile("drizzle/" + entry.tag + ".sql", "utf8");
      await sandbox.begin(async (tx) => {
        for (const part of migration.split("--> statement-breakpoint"))
          if (part.trim()) await tx.unsafe(part);
      });
    }
    await start({ DATABASE_URL: uri.href });
    const c = client(),
      email = randomUUID() + "@local.test",
      password = "Qa2" + randomUUID();
    expect(await c("auth/register", "POST", { name: "题库检查", email, password }), 201, "register");
    await login(c, email, password);
    const { date } = expect(await c("exercises/today?language=zh&count=5"), 200, "plan day");
    const held = randomUUID();
    const create = (count) => c("exercises/generate", "POST", { language: "zh", count });
    await sandbox`insert into exercise_generation_locks(date,language,owner_token,locked_until)
      values(${date},'zh',${held},clock_timestamp()+interval '75 seconds')`;
    assert.equal((await create(3)).code, "GENERATION_IN_PROGRESS");
    const [owner] = await sandbox`select owner_token from exercise_generation_locks where date=${date}`;
    assert.equal(owner.owner_token, held);
    assert.equal((await sandbox`select id from exercises`).length, 0);
    tick("active lesson lease cannot be overwritten or released by a competitor");
    await sandbox`update exercise_generation_locks set locked_until=clock_timestamp()-interval '1 second' where owner_token=${held}`;
    const batch = await Promise.all([create(3), create(3), create(3), create(3)]);
    assert(batch.every((r) => r.status === 200 || r.code === "GENERATION_IN_PROGRESS"));
    assert.equal(batch.filter((r) => r.data?.generated === 3).length, 1);
    const first = batch.find((r) => r.status === 200).data.exercises;
    assert.equal(first.length, 3);
    const expanded = expect(await create(5), 200, "add two");
    assert.equal(expanded.generated, 2);
    assert.deepEqual(expanded.exercises.slice(0, 3), first);
    assert.equal(new Set(expanded.exercises.map((x) => x.content)).size, 5);
    assert.equal(expect(await create(5), 200, "cache").generated, 0);
    assert.equal((await sandbox`select id from exercises`).length, 5);
    assert.equal((await sandbox`select owner_token from exercise_generation_locks`).length, 0);
    tick(
      "four writers recover an expired lease exactly once, append two slots and reuse five unique exercises",
    );
    const request = {
      exerciseId: first[0].id,
      requestId: randomUUID(),
      revision: 0,
      contentType: "audio/webm",
      sizeBytes: 16384,
    };
    const authorize = (data = request) => c("uploads/audio", "POST", data);
    const same = await Promise.all([authorize(), authorize(), authorize(), authorize()]);
    const ids = same.map((r) => expect(r, 200, "parallel request").uploadId);
    assert.equal(new Set(ids).size, 1);
    const usage = async () => (await sandbox`select used from upload_quota`)[0].used;
    assert.equal(await usage(), 1);
    assert.equal((await authorize({ ...request, sizeBytes: 15000 })).status, 409);
    assert.equal(await usage(), 1);
    const other = () => authorize({ ...request, requestId: randomUUID() });
    for (let i = 0; i < 18; i++) expect(await other(), 200, "new slot");
    assert.equal(await usage(), 19);
    const last = await Promise.all([other(), other(), other(), other()]);
    assert.deepEqual(last.map((x) => x.status).sort(), [200, 429, 429, 429]);
    assert(
      last
        .filter((x) => x.status === 429)
        .every((x) => x.code === "UPLOAD_QUOTA" && Number(x.retryAfter) > 0),
    );
    assert.equal(await usage(), 20);
    assert.equal((await sandbox`select id from audio_uploads`).length, 20);
    assert.equal(expect(await authorize(), 200, "receipt at cap").uploadId, ids[0]);
    await start({ DATABASE_URL: uri.href });
    assert.equal((await other()).code, "UPLOAD_QUOTA");
    assert.equal(expect(await authorize(), 200, "receipt after restart").uploadId, ids[0]);
    await sandbox`update upload_quota set reset_at=clock_timestamp()-interval '1 second'`;
    expect(await other(), 200, "quota renewal");
    assert.equal(await usage(), 1);
    tick(
      "parallel requests share one slot, 20 distinct grants survive process restart, replays and expiry are independent",
    );
  } finally {
    await stop();
    await sandbox.end();
    await sql`drop database ${sql(name)}`;
  }
}

async function exerciseLimiter() {
  const attempt = () => client()("auth/register", "POST", {});
  await start({ RATE_LIMIT_ALLOW_IN_MEMORY: "0" });
  assert.equal((await attempt()).status, 503);
  tick("missing shared limiter stops new registrations without any external calls");
  // This local SDK transport fixture never forwards a request.
  let hits = 0,
    leaked = false;
  const fixture = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    hits++;
    if (body.includes("192.0.2.2") || body.includes(":unknown")) leaked = true;
    setTimeout(() => {
      if (!res.destroyed) {
        res.writeHead(503);
        res.end();
      }
    }, 6700).unref();
  });
  await new Promise((ok, fail) => {
    fixture.once("error", fail);
    fixture.listen(33674, "127.0.0.1", ok);
  });
  try {
    await start({
      UPSTASH_REDIS_REST_URL: "http://127.0.0.1:33674",
      UPSTASH_REDIS_REST_TOKEN: randomUUID().replaceAll("-", ""),
      PRACTICE_TRUST_PROXY: "1",
    });
    const timeout = await client()("auth/register", "POST", {}, { "x-forwarded-for": "192.0.2.2" });
    assert(hits > 0 && !leaked);
    assert.equal(timeout.status, 503);
    assert.equal(timeout.code, "SERVICE_UNAVAILABLE");
    tick("Upstash SDK timeout against a loopback substitute returns 503 and does not send a plain IP");
  } finally {
    await stop();
    fixture.closeAllConnections();
    await new Promise((ok) => fixture.close(ok));
  }
  // Invalid form only. No identities or records are created.
  await start();
  const c = client();
  for (let n = 0; n < 5; n++)
    assert.equal(
      (await c("auth/register", "POST", {}, { "x-forwarded-for": "192.0.2." + n })).status,
      400,
    );
  const limited = await attempt();
  assert.equal(limited.status, 429);
  assert(Number(limited.retryAfter) > 0);
  tick("untrusted proxy metadata stays in one bucket and 429 supplies Retry-After");
}

const task = process.argv[2] ?? "all";
try {
  const [{ data_directory }] = await sql`show data_directory`;
  assert(data_directory.replaceAll("\\", "/").endsWith("/work/dev/pg"));
  assert(
    ["all", "local", "objects", "browser", "switches", "bench", "generation", "limiter"].includes(task),
  );
  if (task === "all") {
    step = "upgrade";
    await run(process.execPath, ["tests/upgrade.mjs"]);
  }
  if (task === "all" || task === "limiter") {
    step = "limiter";
    await exerciseLimiter();
  }
  if (task === "all" || task === "generation") {
    step = "generation";
    await exerciseGeneration();
  }
  if (task === "all" || task === "local") {
    step = "local";
    await start();
    await run(process.execPath, ["tests/isolated.mjs"]);
  }
  if (task === "all" || task === "objects") {
    step = "objects";
    await start(objectEnv);
    await run(process.execPath, ["tests/isolated.mjs"], objectEnv);
  }
  if (task === "all" || task === "browser") {
    step = "browser";
    await start();
    await run("python", ["-u", "tests/browser/qa-account.py"]);
  }
  if (task === "all" || task === "switches") await exerciseSwitches();
  if (task === "all" || task === "bench") {
    step = "bench";
    await start();
    await benchmark(sql);
  }
  tick("finished " + task);
} catch (error) {
  console.error(
    "Stopped in",
    step,
    error.name,
    error.code ?? "",
    /^(?:retry rejected: [A-Z_]+|Timeout in [a-z ]+)$/.test(error.message) ? error.message : "",
    error.stack?.match(/(?:suite|recovery|history-benchmark|fixture-client)\.mjs:\d+:\d+/)?.[0] ?? "",
  );
  process.exitCode = 1;
} finally {
  await stop();
  if (provider) {
    provider.closeAllConnections();
    provider.close();
  }
  await sql.end();
}
