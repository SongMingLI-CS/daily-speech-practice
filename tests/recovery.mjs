import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rmdir, unlink, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import postgres from "postgres";

// Only invoked from the newly initialized synthetic cluster. Neither archive
// data nor connection information is put in the command line or the logs.
export async function recoveryDrill(sql, config, sample) {
  const { id, uploadId, exerciseId, day, audio, score } = sample;
  assert(process.env.PRACTICE_TEST_DISPOSABLE === "1" && process.env.PRACTICE_FRESH_RESTORE === "1");
  assert(
    config.hostname === "127.0.0.1" &&
      config.port === "56493" &&
      config.username === "practice_test" &&
      config.pathname === "/postgres" &&
      !config.search,
  );
  const [dir] = await sql`show data_directory`;
  assert.equal(await realpath(dir.data_directory), await realpath(resolve("..", "pg")));
  assert((await realpath(process.cwd())).replaceAll("\\", "/").endsWith("/work/dev/site"));
  const [owned] =
    await sql`select object_key from audio_uploads where user_id=${id} and id=${uploadId} and exercise_id=${exerciseId} and backend='local'`;
  const object = owned.object_key;
  assert(
    object.startsWith("audio/" + id + "/" + exerciseId + "/") &&
      /^[a-f0-9-]{36}\.webm$/.test(object.split("/").at(-1)) &&
      object.split("/").length === 4,
  );
  // Local backend resolves the complete object key under data/audio.
  const file = await realpath(join("data", "audio", object));
  assert(file.startsWith((await realpath(join("data", "audio"))) + sep));
  const clip = await readFile(file);
  assert(clip.equals(audio));
  const digest = createHash("sha256").update(clip).digest("hex");
  function pg(tool, args, input) {
    const child = spawnSync(
      tool,
      ["--no-password", "-h", "127.0.0.1", "-p", "56493", "-U", "practice_test", ...args],
      {
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          PGPASSWORD: decodeURIComponent(config.password),
        },
        input,
        windowsHide: true,
        timeout: 45000,
        maxBuffer: 32 * 1024 * 1024,
      },
    );
    if (child.error || child.status !== 0) throw new Error(tool + " failed");
    return child.stdout;
  }
  // A pre-deletion archive is not authoritative after the user has left.
  // Compare with a separate, current reference while all writers are stopped.
  // Only non-identifying outcomes are ever printed.
  async function reference(conn) {
    const [row] = await conn`select
      exists(select 1 from users where id=${id}) as account,
      exists(select 1 from user_progress where user_id=${id}) as progress,
      exists(select 1 from audio_uploads where user_id=${id}) as upload,
      exists(select 1 from cleanup_jobs where object_key=${object}) as pending`;
    return row;
  }
  function snapshot() {
    return pg("pg_dump", [
      "--format=custom",
      "--no-owner",
      "--no-privileges",
      "--dbname=postgres",
    ]);
  }
  async function verify(mode, archive) {
    const started = performance.now();
    const dump = archive ?? snapshot();
    assert(dump.subarray(0, 5).toString() === "PGDMP");
    const dbName = "restore_" + randomUUID().replaceAll("-", "");
    const dest = new URL(config.href);
    dest.pathname = "/" + dbName;
    await sql`create database ${sql(dbName)}`;
    const db = postgres(dest.href, { max: 1, connect_timeout: 5, onnotice: () => {} });
    try {
      pg(
        "pg_restore",
        [
          "--exit-on-error",
          "--single-transaction",
          "--no-owner",
          "--no-privileges",
          "--dbname=" + dbName,
        ],
        dump,
      );
      const rows =
        await db`select p.score, p.practice_day::text as day, a.digest, a.declared_bytes, a.object_key
        from user_progress p join audio_uploads a on p.effective_upload_id=a.id and p.audio_key=a.object_key
        and a.exercise_id=p.exercise_id and a.user_id=p.user_id
        where p.user_id=${id} and p.exercise_id=${exerciseId} and a.id=${uploadId}
          and p.status='completed' and a.state='completed'`;
      const pending =
        await db`select reason from cleanup_jobs where object_key=${object} and backend='local'`;
      const current = await reference(sql);
      const restored = await reference(db);
      assert.equal(current.account, mode === "active");
      assert.equal(current.progress, current.account);
      assert.equal(current.upload, current.account);
      assert.equal(current.pending, !current.account);
      const matches = Object.keys(current).every((key) => current[key] === restored[key]);
      if (mode === "stale") {
        assert(!matches && restored.account && rows.length === 1 && !pending.length);
        console.log("PASS pre-deletion dump rejected against current reference, kept offline");
        return;
      }
      assert(matches);
      if (mode === "revoked") {
        assert.equal(rows.length, 0);
        assert.equal((await db`select id from users where id=${id}`).length, 0);
        assert.equal((await db`select id from audio_uploads where user_id=${id}`).length, 0);
        assert.equal((await db`select id from user_progress where user_id=${id}`).length, 0);
        assert.equal(pending.length, 1);
        assert.equal(pending[0].reason, "account");
        assert((await readFile(file)).equals(clip));
      } else {
        assert.equal(rows.length, 1);
        assert.equal(rows[0].score, score);
        assert.equal(rows[0].day, day);
        assert.equal(rows[0].object_key, object);
        assert.equal(rows[0].digest, digest);
        assert.equal(rows[0].declared_bytes, clip.length);
        assert.equal(pending.length, 0);
        // Rehydrate only the immutable object named by the validated row.
        // This directory is separate from Next's live audio root.
        const stage = await mkdtemp(resolve("..", "restore-object-"));
        const path = join(stage, "restored.webm");
        try {
          await writeFile(path, clip, { flag: "wx", mode: 0o600 });
          try {
            const copy = await readFile(path);
            const valid = (input) =>
              input.length === rows[0].declared_bytes &&
              createHash("sha256").update(input).digest("hex") === rows[0].digest;
            assert(valid(copy) && copy.equals(audio));
            assert(!valid(copy.subarray(1)));
            const damaged = Buffer.from(copy);
            damaged[0] ^= 1;
            assert(!valid(damaged));
            const decoded = spawnSync(
              process.env.PRACTICE_FFMPEG || "ffmpeg",
              [
                "-nostdin", "-v", "error", "-protocol_whitelist", "pipe",
                "-f", "webm", "-i", "pipe:0", "-vn", "-ac", "1", "-ar", "16000",
                "-f", "s16le", "pipe:1",
              ],
              { input: copy, windowsHide: true, timeout: 15000, maxBuffer: 200000 },
            );
            assert(!decoded.error && decoded.status === 0);
            assert(Math.abs(decoded.stdout.length / 32000 - 2) < 0.1);
            console.log("PASS separate object restore decoded, truncated and altered objects refused");
          } finally {
            await unlink(path);
          }
        } finally {
          await rmdir(stage);
        }
      }
      console.log(
        "PASS pg_dump + pg_restore",
        mode === "revoked"
          ? "deleted account absent, remaining object quarantined for cleanup"
          : "effective audio digest, length, score and day match",
        Math.round(performance.now() - started),
        "ms",
      );
      return dump;
    } finally {
      await db.end();
      await sql`drop database ${sql(dbName)}`;
    }
  }
  const original = await verify("active");
  return {
    async checkRevoked() {
      await verify("revoked");
      await verify("stale", original);
    },
    async checkPurged() {
      await assert.rejects(readFile(file), { code: "ENOENT" });
      console.log("PASS revoked original file physically absent after resumed cleanup");
    },
  };
}
