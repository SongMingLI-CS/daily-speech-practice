/**
 * Integration contract for an ephemeral PostgreSQL cluster and a Next server
 * built from this checkout. Never point this at an existing account database.
 * Both services and the synthetic provider must be on loopback.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { strict as assert } from "node:assert";
import postgres from "postgres";
import { hash } from "bcryptjs";
import { startObjectFixture } from "./objects.mjs";

import { base, client, expect, login, tone, until } from "./fixture-client.mjs";
const config = new URL(process.env.DATABASE_URL ?? "about:blank");
if (
  process.env.PRACTICE_TEST_DISPOSABLE !== "1" ||
  config.hostname !== "127.0.0.1" ||
  config.username !== "practice_test" ||
  config.port !== "56493" ||
  config.pathname !== "/postgres" ||
  config.search ||
  process.env.NEXTAUTH_URL !== base ||
  process.env.OPENAI_TRANSCRIPTION_BASE_URL !== "http://127.0.0.1:33672/v1" ||
  process.env.TRANSCRIPTION_API_KEY !== "synthetic-server" ||
  !process.env.CRON_SECRET
) {
  throw new Error("Needs isolated test services. Read the test guide first.");
}
const sql = postgres(process.env.DATABASE_URL, { max: 3, onnotice: () => {} });
const [{ data_directory }] = await sql`show data_directory`;
if (!data_directory.replaceAll("\\", "/").endsWith("/work/dev/pg")) throw new Error("Wrong cluster");
const run = randomUUID();
const objects = process.env.PRACTICE_FIXTURE_BACKEND === "r2" ? await startObjectFixture() : null;
let calls = 0,
  behavior = "success",
  gate = null,
  release = () => {};
const provider = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/audio/transcriptions") {
    res.writeHead(404).end();
    return;
  }
  let bytes = 0;
  for await (const data of req) bytes += data.length;
  const mode = behavior;
  calls++;
  if (mode === "hold") await gate;
  res.setHeader("Content-Type", "application/json");
  if (!bytes || mode === "reject") {
    res.writeHead(400).end('{"error":"synthetic refusal"}');
    return;
  }
  if (mode === "temporary") {
    res.writeHead(503).end("{}");
    return;
  }
  if (mode === "malformed") {
    res.end(JSON.stringify({ unexpected: "private response text", usage: { total_tokens: 4 } }));
    return;
  }
  const text =
    mode === "empty" ? "  " : mode === "hold" ? "这个结果应该被丢弃" : "山谷醒得很慢第一缕阳光";
  res.end(JSON.stringify({ text, usage: { total_tokens: 10 } }));
});
await new Promise((resolve, reject) => {
  provider.once("error", reject);
  provider.listen(33672, "127.0.0.1", resolve);
});
let cases = 0;
function pass(name) {
  console.log("ok", ++cases, name);
}
const secret = { authorization: "Bearer " + process.env.CRON_SECRET };
const main = client(),
  stale = client(),
  other = client();
const password = "Qa7" + randomUUID(),
  newPassword = "New9" + randomUUID();
const email = run + "@local.test",
  email2 = "second-" + email;
let user, second;
const audio = tone(),
  altered = tone("webm", 2, 650);
assert.equal(audio.length, altered.length);
assert.notDeepEqual(audio, altered);
const cron = () => main("cron/assessments", "GET", undefined, secret);
const grantBody = (eid, revision, requestId = randomUUID()) => ({
  exerciseId: eid,
  requestId,
  revision,
  contentType: "audio/webm;codecs=opus",
  sizeBytes: audio.length,
});
const grant = async (eid, revision) =>
  expect(await main("uploads/audio", "POST", grantBody(eid, revision)), 200, "grant").uploadId;
const write = (c, id, bytes = audio, mime = "audio/webm") =>
  c("uploads/audio/body", "POST", bytes, { "x-upload-id": id, "content-type": mime });
const confirm = (eid, id) =>
  main("uploads/audio", "PATCH", { uploadId: id, exerciseId: eid, durationMs: 5200 });
const state = async (eid) => expect(await main("assessments?exerciseId=" + eid), 200, "read status");
const outcome = async (eid, desired) =>
  until(async () => {
    const r = await state(eid);
    return r.status === desired ? r : null;
  }, desired);
const getRow = async (id) =>
  (
    await sql`select state,attempts,lease_id,practice_day::text,error_code from audio_uploads where id=${id}`
  )[0];
function hold() {
  behavior = "hold";
  gate = new Promise((r) => {
    release = r;
  });
}
try {
  expect(await main("settings"), 401, "anonymous");
  expect(
    await main("cron/assessments", "GET", undefined, { "x-vercel-cron": "1" }),
    401,
    "scheduler header",
  );
  expect(await cron(), 200, "scheduler");
  pass("unauthenticated requests and scheduler credential boundary");
  const register = async (c, mail) =>
    expect(
      await c("auth/register", "POST", { name: "练习测试", email: mail, password }),
      201,
      "register",
    ).id;
  user = await register(main, email);
  second = await register(other, email2);
  await login(main, email, password);
  await login(stale, email, password);
  await login(other, email2, password);
  expect(
    await main("settings", "GET", undefined, { "x-practice-account": second }),
    401,
    "account changed in a second tab",
  );
  pass("two synthetic accounts and concurrent sessions");
  const weak = await main("account/password", "POST", {
    currentPassword: password,
    newPassword: "abcdefgh",
  });
  expect(weak, 400, "weak credential");
  const races = await Promise.all(
    [main, stale].map((c) => c("account/password", "POST", { currentPassword: password, newPassword })),
  );
  assert.equal(races.filter((r) => r.status === 200).length, 1, "only one password writer");
  expect(await stale("settings"), 401, "stale session");
  expect(await main("settings"), 401, "original session");
  await login(client(), email, password, false);
  await login(main, email, newPassword);
  pass("password CAS, revoke old tokens, log back in");
  const legacy = client(),
    address = "legacy-" + email;
  const oldPassword = "旧".repeat(27);
  const [{ id: oldId }] =
    await sql`insert into users(email,name) values (${address},'legacy') returning id`;
  await sql`insert into user_credentials(user_id,password_hash) values(${oldId},${await hash(oldPassword, 10)})`;
  await login(legacy, address, oldPassword);
  expect(
    await legacy("account/password", "POST", { currentPassword: oldPassword, newPassword }),
    200,
    "upgrade legacy credentials",
  );
  expect(await legacy("settings"), 401, "legacy session invalidated");
  await login(legacy, address, newPassword);
  expect(await legacy("account", "DELETE", { email: address }), 200, "legacy removal");
  expect(
    await main("account", "PATCH", { name: "测试" }, { origin: "https://other.invalid" }),
    403,
    "cross-origin edit",
  );
  for (const [path, method] of [
    ["progress/history", "GET"],
    ["uploads/audio", "POST"],
    ["exercises/generate", "POST"],
    ["assessments", "POST"],
    ["account", "DELETE"],
  ]) {
    expect(
      await stale(path, method, method === "POST" || method === "DELETE" ? {} : undefined),
      401,
      "revoked session " + path,
    );
  }
  pass("legacy credential login, successful reset, stale-session and cross-origin write checks");
  const original = expect(await main("settings"), 200, "settings");
  await sql`update user_settings set time_zone='Invalid/Legacy' where user_id=${original.userId}`;
  const legacySettings = expect(await main("settings"), 200, "legacy zone");
  assert.equal(legacySettings.timeZone, "Asia/Shanghai");
  expect(
    await main("settings", "PATCH", { revision: original.revision, timeZone: "Invalid/Legacy" }),
    400,
    "reject invalid zone",
  );
  const saved = expect(
    await main("settings", "PATCH", { revision: original.revision, dailyCount: 5 }),
    200,
    "settings write",
  );
  assert.equal(saved.timeZone, original.timeZone);
  await sql`update user_settings set time_zone=${original.timeZone} where user_id=${original.userId}`;
  pass("invalid legacy timezone cannot break settings reads and writes");
  expect(
    await main("settings", "PATCH", { revision: 0, defaultLanguage: "en" }),
    409,
    "stale preference",
  );
  pass("settings patch never clobbers unrelated fields");
  const plan = expect(
    await main("exercises/generate", "POST", { language: "zh", count: 5 }),
    200,
    "lessons",
  );
  assert.equal(plan.exercises.length, 5);
  assert.equal(new Set(plan.exercises.map((e) => e.content)).size, 5);
  const [eid, eid2, eid3, eid4, eid5] = plan.exercises.map((x) => x.id);
  const checkContainer = async (mime, bytes, expected, validMs = 0) => {
    const params = { ...grantBody(eid, 0), contentType: mime, sizeBytes: bytes.length };
    const up = expect(await other("uploads/audio", "POST", params), 200, "decode grant");
    expect(
      await write(other, up.uploadId, bytes, mime),
      expected,
      "decode " + mime + " " + bytes.length,
    );
    const [row] =
      await sql`select state,decoded_duration_ms from audio_uploads where id=${up.uploadId}`;
    assert.equal(row.state, expected === 200 ? "uploaded" : "issued");
    if (validMs) assert(Math.abs(row.decoded_duration_ms - validMs) < 90);
    else assert.equal(row.decoded_duration_ms, null);
  };
  const bad = audio.slice();
  bad.fill(0, 4);
  await checkContainer("audio/webm", bad, 400);
  await checkContainer("audio/webm", tone("webm", 0.42), 400);
  await checkContainer("audio/webm", tone("webm", 181.25), 400);
  await checkContainer("audio/ogg", tone("ogg"), 200, 2000);
  await checkContainer("audio/mp4", tone("mp4"), 200, 2000);
  await checkContainer("audio/mp4", tone("m4a", 6), 200, 6000);
  expect(
    await other("uploads/audio", "POST", { ...grantBody(eid, 0), sizeBytes: 20 * 1024 * 1024 }),
    200,
    "exact size cap",
  );
  expect(
    await other("uploads/audio", "POST", { ...grantBody(eid, 0), sizeBytes: 20 * 1024 * 1024 + 1 }),
    400,
    "beyond size cap",
  );
  assert.equal(calls, 0);
  pass("real decoding: malformed, short, long, Ogg, fragmented MP4, trailing-index M4A, 20 MiB cap");
  const g = grantBody(eid, 0);
  const first = expect(await main("uploads/audio", "POST", g), 200, "first grant");
  const id = first.uploadId;
  const [storage] = await sql`select backend from audio_uploads where id=${id}`;
  assert.equal(storage.backend, objects ? "r2" : "local");
  assert(!first.objectKey, "opaque authorization");
  assert.equal(expect(await main("uploads/audio", "POST", g), 200, "repeat grant").uploadId, id);
  expect(await write(other, id), 404, "separate account");
  expect(await confirm(eid, id), 409, "unwritten body");
  expect(await write(main, id, audio.slice(0, -1)), 400, "length");
  expect(await write(main, id, new Uint8Array(audio.length)), 400, "format");
  expect(await write(main, id), 200, "first body");
  expect(await write(main, id), 200, "same body");
  expect(await write(main, id, altered), 409, "different body");
  pass("scoped upload grants, size, container type and immutable content");
  const answers = await Promise.all([confirm(eid, id), confirm(eid, id)]);
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 202], "confirmation replay");
  const done = await outcome(eid, "completed");
  assert.equal(done.revision, 1);
  assert(Math.abs(done.assessment.durationMs - 2000) < 40, "decoded time overrides client declaration");
  const [durations] =
    await sql`select decoded_duration_ms,duration_ms from audio_uploads where id=${id}`;
  assert.equal(durations.duration_ms, 5200);
  assert.equal(durations.decoded_duration_ms, done.assessment.durationMs);
  assert.equal(done.assessment.recognitionConfidence, null);
  assert.equal(done.assessment.pronunciationScore, null);
  assert.equal(done.assessment.scoreVersion, "coverage-v2");
  assert.equal(done.assessment.practiceDay, plan.date);
  assert.equal(calls, 1);
  if (objects) {
    const n = objects.objects.size;
    assert(n >= 4);
    objects.distort = true;
    expect(await main(`progress/${eid}/audio`), 503, "changed object must not play");
    objects.distort = false;
    pass("S3-compatible loopback rejects changed bytes during read");
  }
  const range = await main(`progress/${eid}/audio`, "GET", undefined, { range: "bytes=0-15" });
  expect(range, 206, "range playback");
  assert.deepEqual(range.bytes, audio.slice(0, 16));
  expect(await other(`progress/${eid}/audio`), 404, "audio owner");
  expect(
    await main(`progress/${eid}/audio`, "GET", undefined, { range: "bytes=2000000000-" }),
    416,
    "past end",
  );
  pass("one confirmation, one provider call, one effective score and partial playback");
  behavior = "reject";
  const again = await grant(eid, 1);
  expect(await write(main, again, altered), 200, "second body");
  expect(await confirm(eid, again), 202, "second confirm");
  const failed = await outcome(eid, "failed");
  assert.equal(failed.errorCode, "REJECTED");
  assert.equal(failed.effectiveResult.assessedAt, done.assessment.assessedAt);
  assert.deepEqual((await main(`progress/${eid}/audio`)).bytes, audio);
  assert(!JSON.stringify(failed).includes("synthetic refusal"));
  pass("rejected replacement leaves the old score, timestamp and audio intact");
  const expired = await grant(eid, 2);
  expect(await write(main, expired), 200, "body before expiry");
  await sql`update audio_uploads set expires_at=now()-interval '1 second' where id=${expired}`;
  expect(await confirm(eid, expired), 410, "expired confirmation");
  assert.equal((await getRow(again)).state, "failed");
  assert.equal((await state(eid)).retryable, true);
  assert.equal((await getRow(expired)).state, "uploaded");
  pass("expired replacement does not retire a retryable attempt");
  behavior = "success";
  const next = expect(
    await main("assessments", "POST", { attemptId: again, exerciseId: eid }),
    200,
    "retry",
  );
  assert(["pending", "processing", "completed"].includes(next.status));
  const improved = await outcome(eid, "completed");
  assert.equal(improved.attempts, 2);
  assert.equal(improved.effectiveResult.practiceDay, done.assessment.practiceDay);
  assert.deepEqual((await main(`progress/${eid}/audio`)).bytes, altered);
  expect(await confirm(eid, id), 200, "old confirmation");
  const replay = expect(await main("uploads/audio", "POST", g), 200, "old grant after newer success");
  assert.equal(replay.confirmed, true);
  assert.equal(replay.uploadId, id);
  expect(
    await main(`progress/${eid}/audio?take=${id}`),
    409,
    "no replacement audio under old feedback",
  );
  assert.equal((await state(eid)).attemptId, again);
  const hist = expect(await main("progress/history"), 200, "history");
  assert.equal(hist.stats.totalDays, 1);
  assert.equal(hist.points.length, 1);
  const cal = expect(await main("progress/calendar?month=" + plan.date.slice(0, 7)), 200, "calendar");
  assert.equal(cal.days[0].date, hist.points[0].date);
  assert.equal(cal.days[0].count, 1);
  pass("retry atomically publishes latest audio without double counting; dates agree");
  hold();
  const revokeId = await grant(eid, 2),
    revoke = { exerciseId: eid, attemptId: revokeId };
  expect(await write(main, revokeId), 200, "body to cancel");
  const prior = calls;
  expect(await confirm(eid, revokeId), 202, "begin revoke");
  await until(() => calls > prior, "held for withdrawal");
  await sql`update audio_uploads set practice_day=practice_day-1 where id=${revokeId}`;
  const active = expect(await main("progress/history"), 200, "active queue");
  assert.equal(active.unfinished[0].attemptId, revokeId);
  assert(active.unfinished[0].hasResult);
  assert.notEqual(active.unfinished[0].day, active.today);
  expect(await other("assessments", "DELETE", revoke), 409, "wrong identity");
  expect(
    await main("assessments", "DELETE", { ...revoke, attemptId: again }),
    409,
    "cannot withdraw a published result",
  );
  const after = expect(await main("assessments", "DELETE", revoke), 200, "cancel held worker");
  expect(
    await main("progress/" + eid, "DELETE", undefined, { "If-Match": improved.deleteVersion }),
    412,
    "stale deletion after a concurrent change",
  );
  assert.equal(after.status.attemptId, again);
  assert.equal(after.status.revision, 4);
  assert.equal(after.status.assessment.assessedAt, improved.assessment.assessedAt);
  release();
  await delay(700);
  assert.equal((await getRow(revokeId)).state, "retired");
  assert.equal((await state(eid)).attemptId, again);
  assert.deepEqual((await main(`progress/${eid}/audio`)).bytes, altered);
  assert.equal(
    expect(await main("progress/history"), 200, "queue after withdrawal").unfinished.length,
    0,
  );
  pass("withdraw a prior-day re-recording, ignore late callback and keep the older result");
  hold();
  const held = await grant(eid2, 0);
  expect(await write(main, held), 200, "write for takeover");
  const count = calls;
  expect(await confirm(eid2, held), 202, "hold");
  await until(() => calls > count, "start old worker");
  const oldLease = (await getRow(held)).lease_id;
  assert(oldLease);
  await sql`update audio_uploads set lease_until=now()-interval '1 second' where id=${held}`;
  behavior = "success";
  const workers = await Promise.all([cron(), cron()]);
  for (const worker of workers) expect(worker, 200, "cron contenders");
  const won = await outcome(eid2, "completed");
  assert.equal(won.attempts, 2);
  release();
  await delay(800);
  const final = await state(eid2);
  assert.equal(final.assessment.transcript, won.assessment.transcript);
  assert(!final.assessment.transcript.includes("丢弃"));
  assert.equal(calls, count + 2);
  pass("stale worker and competing schedulers cannot overwrite the new lease");
  behavior = "temporary";
  const backoff = await grant(eid3, 0);
  expect(await write(main, backoff), 200, "transient body");
  expect(await confirm(eid3, backoff), 202, "transient confirm");
  await until(async () => {
    const r = await getRow(backoff);
    return r.state === "pending" && r.attempts === 1;
  }, "pending recovery");
  behavior = "success";
  await sql`update audio_uploads set next_run_at=now()-interval '1 second' where id=${backoff}`;
  expect(await cron(), 200, "disconnected recovery");
  assert.equal((await outcome(eid3, "completed")).attempts, 2);
  pass("pending work survives a closed client and retries after backoff");
  const interrupted = await grant(eid4, 0);
  const [{ digest }] = await sql`select digest from audio_uploads where id=${held}`;
  await sql`update audio_uploads set state='writing', digest=${digest} where id=${interrupted}`;
  expect(await write(main, interrupted, altered), 409, "lost writer with wrong bytes");
  expect(await write(main, interrupted), 200, "resume writer before object creation");
  await sql`update audio_uploads set state='writing' where id=${interrupted}`;
  expect(await write(main, interrupted), 200, "adopt after atomic create");
  behavior = "empty";
  expect(await confirm(eid4, interrupted), 202, "invalid provider response");
  const empty = await outcome(eid4, "failed");
  assert.equal(empty.retryable, false);
  assert.equal(empty.effectiveResult, null);
  assert.equal(empty.errorCode, "NO_SPEECH");
  pass("resume interrupted immutable writes, reject empty recognition");
  const malformed = await grant(eid4, empty.revision);
  expect(await write(main, malformed), 200, "new body");
  behavior = "malformed";
  const countBefore = calls;
  expect(await confirm(eid4, malformed), 202, "provider schema mismatch");
  const unusable = await outcome(eid4, "failed");
  assert.equal(unusable.errorCode, "INVALID_RESPONSE");
  assert.equal(unusable.retryable, true);
  assert(!JSON.stringify(unusable).includes("private response text"));
  const [entry] = await sql`select status,units from provider_calls where operation_id=${malformed}`;
  assert.equal(entry.status, "invalid");
  assert.equal(entry.units, 4);
  expect(await cron(), 200, "no automatic retry for unusable service output");
  assert.equal(calls, countBefore + 1);
  behavior = "success";
  expect(
    await main("assessments", "POST", { attemptId: malformed, exerciseId: eid4 }),
    200,
    "manual retry with same audio",
  );
  const recovered = await outcome(eid4, "completed");
  assert.equal(recovered.attempts, 2);
  assert.equal(recovered.attemptId, malformed);
  assert.equal(calls, countBefore + 2);
  pass("invalid transcription retained for manual retry without automatic spend");
  const capped = await grant(eid5, 0);
  expect(await write(main, capped), 200, "capped body");
  behavior = "temporary";
  expect(await confirm(eid5, capped), 202, "capped confirm");
  await until(async () => {
    const r = await getRow(capped);
    return r.state === "pending" && r.attempts === 1;
  }, "first timeout");
  await sql`update audio_uploads set state='processing', attempts=3, lease_id=gen_random_uuid(), lease_until=now()-interval '1 second' where id=${capped}`;
  const attemptsBefore = calls;
  expect(await cron(), 200, "exhausted recovery");
  const stopped = await outcome(eid5, "failed");
  assert.equal(stopped.retryable, false);
  assert.equal(stopped.attempts, 3);
  assert.equal(calls, attemptsBefore);
  expect(
    await main("assessments", "POST", { attemptId: capped, exerciseId: eid5 }),
    200,
    "max attempts",
  );
  assert.equal(calls, attemptsBefore);
  pass("expired third attempt terminates without another provider call");
  hold();
  const last = await grant(eid3, 1);
  expect(await write(main, last), 200, "delete during assessment");
  const before = calls;
  expect(await confirm(eid3, last), 202, "delete confirmation");
  await until(() => calls > before, "old job started");
  expect(await main("progress/" + eid3, "DELETE"), 428, "erase requires a current view");
  expect(
    await main("progress/" + eid3, "DELETE", undefined, { "If-Match": improved.deleteVersion }),
    412,
    "wrong record",
  );
  const current = await state(eid3);
  expect(
    await main("progress/" + eid3, "DELETE", undefined, { "If-Match": current.deleteVersion }),
    200,
    "erase",
  );
  release();
  await delay(700);
  expect(await main("assessments?exerciseId=" + eid3), 404, "no resurrection");
  expect(await main(`progress/${eid3}/audio`), 404, "play after erasure");
  pass("deletion during transcription cannot resurrect progress");
  const logs = await sql`select pc.stage,pc.status,pc.units,pc.elapsed_ms from provider_calls pc
    join audio_uploads a on a.id=pc.operation_id where a.user_id=${user} and stage='transcribe'`;
  // The deleted exercise no longer supplies its upload identity. Count its
  // calls by the known ids from this run, without inspecting other tenants.
  const priorCalls =
    await sql`select id from provider_calls where operation_id in (${last},${backoff})`;
  assert.equal(logs.length + priorCalls.length, calls);
  assert(logs.every((r) => r.elapsed_ms >= 0 && r.status !== "unknown"));
  assert(logs.some((r) => r.status === "rejected") && logs.some((r) => r.status === "temporary"));
  assert(logs.filter((r) => r.status === "received").every((r) => r.units === 10));
  pass("each synthetic provider request accounted for, including rejected and late responses");
  const [visible] = await sql`select object_key,backend from audio_uploads where id=${again}`;
  await sql`insert into cleanup_jobs(object_key,backend,reason) values(${visible.object_key},${visible.backend},'guard-fixture')`;
  const sweep = expect(await cron(), 200, "guard cleanup");
  assert(sweep.metrics?.queue.cleanupRetry >= 1);
  assert(sweep.metrics?.providers.some((row) => row.stage === "transcribe" && row.requests > 0));
  assert(!JSON.stringify(sweep.metrics).includes(user));
  assert(!JSON.stringify(sweep.metrics).includes("audio/"));
  pass("scheduler returns aggregate backlog, elapsed time and usage without object or account details");
  const [deferred] =
    await sql`select attempts,next_run_at>now() as waiting,lease_id from cleanup_jobs where object_key=${visible.object_key}`;
  assert.equal(deferred.attempts, 1);
  assert(deferred.waiting);
  assert.equal(deferred.lease_id, null);
  assert.deepEqual((await main(`progress/${eid}/audio`)).bytes, altered);
  pass("cleanup defers an active reference without deleting effective audio");
  const entries = await sql`insert into exercises(title,content,language,category,date,exercise_index)
    select 'page','测试','zh','合成',date '2017-04-01' + i/3, 1000+i
    from generate_series(0,95) i returning id`;
  const pageIds = entries.map((row) => row.id);
  await sql`insert into user_progress(user_id,exercise_id,status,score,score_version,completed_at,practice_day)
    select ${second},id,'completed',case when exercise_index%3=1 then 8 else 80 end,
    case when exercise_index%3=1 then 'legacy' else 'coverage-v2' end,date,date
    from exercises where id in ${sql(pageIds)} and category='合成'`;
  const page = async (path = "") =>
    expect(await other("progress/history" + path), 200, "paginated read");
  const start = await page();
  assert.equal(start.points.length, 30);
  assert(start.cursor);
  assert.equal(start.days.length, 32);
  assert(start.days.every((d) => d.score === 80 && d.count === 3));
  const secondPage = await page("?cursor=" + start.cursor);
  const slice = await page("?view=page&cursor=" + start.cursor);
  assert.deepEqual(slice.points, secondPage.points);
  assert.equal(slice.cursor, secondPage.cursor);
  assert(!("days" in slice) && !("unfinished" in slice));
  assert.deepEqual((await page("?view=page")).days, start.days);
  pass("next page omits calendar on request and exactly matches compatibility view");
  const older = await page("?day=2017-04-01");
  assert.equal(older.points.length, 3);
  assert(older.points.every((p) => p.date === "2017-04-01"));
  assert.equal(older.days.length, 32);
  assert.equal(older.cursor, null);
  const month = expect(await other("progress/calendar?month=2017-04"), 200, "mixed calendar");
  assert.equal(month.avgScore, 80);
  assert.equal(month.practiced, 30);
  expect(await other("progress/history?day=2026-02-29"), 400, "bad date");
  expect(await other("progress/history?cursor=2024-02-30.1"), 400, "bad cursor");
  const anchor = start.points.at(-1).exerciseId;
  const anchorStatus = expect(await other("assessments?exerciseId=" + anchor), 200, "anchor read");
  assert.equal(anchorStatus.assessment.audioAvailable, false);
  expect(
    await other("progress/" + anchor, "DELETE", undefined, { "If-Match": anchorStatus.deleteVersion }),
    200,
    "remove cursor anchor",
  );
  let cursor = start.cursor;
  const seen = [...start.points];
  while (cursor) {
    const r = await page("?cursor=" + cursor);
    seen.push(...r.points);
    cursor = r.cursor;
  }
  assert.equal(seen.length, 96);
  assert.equal(new Set(seen.map((p) => p.exerciseId)).size, 96);
  await sql`delete from exercises where id in ${sql(entries.map((r) => r.id))} and category='合成'`;
  pass("96 rows, mixed score versions, calendar filter, stable pagination after deleting the anchor");
  if (objects) objects.rejectDeletion = true;
  expect(await main("account", "DELETE", { email }), 200, "account removal");
  expect(await main("settings"), 401, "deleted user");
  expect(await other("account", "DELETE", { email: email2 }), 200, "other removal");
  await sql`update cleanup_jobs set next_run_at=now() where object_key like ${"audio/" + user + "/%"}`;
  if (objects) {
    expect(await cron(), 200, "storage failure sweep");
    const [{ pending }] =
      await sql`select count(*)::int as pending from cleanup_jobs where attempts>0 and lease_id is null and object_key like ${"audio/" + user + "/%"}`;
    assert(pending > 0);
    assert(objects.failedDeletes > 0);
    objects.rejectDeletion = false;
    await sql`update cleanup_jobs set next_run_at=now() where object_key like ${"audio/" + user + "/%"} or object_key like ${"audio/" + second + "/%"}`;
  }
  for (let i = 0; i < 6; i++) expect(await cron(), 200, "final sweep");
  if (objects) {
    assert.equal(objects.objects.size, 0);
    assert(objects.immutablePuts > 0);
    assert(objects.conflicts > 0);
    pass("conditional object put, write recovery, deferred delete after storage errors and retry");
  }
  const [{ n }] =
    await sql`select count(*)::int as n from cleanup_jobs where object_key like ${"audio/" + user + "/%"}`;
  assert.equal(n, 0);
  assert.equal((await sql`select id from users where id=${user}`).length, 0);
  pass("account revocation and independent cleanup queue");
  console.log("Integration complete", cases, "checks", calls, "synthetic requests");
} catch (err) {
  // Deliberately exclude DB queries, parameters, cookies, URLs and payloads.
  console.error(
    "Integration stopped at",
    cases + 1,
    err instanceof assert.AssertionError ? "assertion failed" : (err.code ?? "request failed"),
    /expected \d+ got|^Timeout in/.test(err.message) ? err.message : "",
    err.stack?.match(/isolated.mjs:\d+:\d+/)?.[0] ?? "",
  );
  process.exitCode = 1;
} finally {
  release();
  provider.closeAllConnections();
  provider.close();
  objects?.close();
  await sql.end();
}
