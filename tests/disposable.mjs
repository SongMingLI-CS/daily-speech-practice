/**
 * Create a new local PostgreSQL cluster for a complete integration run.
 * Opt-in only. Never reuse, drop, or stop a pre-existing cluster.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import postgres from "postgres";

const site = realpathSync(process.cwd());
const folder = resolve(site, "..");
const data = join(folder, "pg");
const marker = join(site, ".next", "BUILD_ID");
const output = join(folder, "evidence");
if (
  process.argv[2] !== "--new-cluster" ||
  !site.replaceAll("\\", "/").endsWith("/work/dev/site") ||
  !existsSync(marker) ||
  existsSync(data) ||
  existsSync(join(site, "data")) ||
  readdirSync(site).some((name) => /^\.env(?:$|\.)/.test(name)) ||
  !process.env.PRACTICE_AXE_JS ||
  !existsSync(process.env.PRACTICE_AXE_JS)
)
  throw new Error(
    "Use a freshly built copy under work/dev/site with no .env*, data or ../pg. Supply PRACTICE_AXE_JS and --new-cluster.",
  );

for (const port of [56493, 33671, 33672, 33673, 33674]) {
  const sock = createServer();
  await new Promise((done, fail) => {
    sock.once("error", fail);
    sock.listen(port, "127.0.0.1", () => sock.close(done));
  });
}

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
    "PRACTICE_AXE_JS",
  ]
    .map((k) => [k, process.env[k]])
    .filter(([, v]) => v),
);
const password = randomBytes(32).toString("hex");
const dbUrl = "postgresql://practice_test:" + password + "@127.0.0.1:56493/postgres";
Object.assign(env, {
  NEXT_TELEMETRY_DISABLED: "1",
  PRACTICE_TEST_DISPOSABLE: "1",
  PRACTICE_FRESH_RESTORE: "1",
  PRACTICE_QA_OUTPUT: output,
  DATABASE_URL: dbUrl,
  PYTHONDONTWRITEBYTECODE: "1",
  PYTHONUTF8: "1",
});
function run(program, args, options = {}) {
  const child = spawnSync(program, args, {
    env,
    windowsHide: true,
    stdio: ["ignore", "inherit", "inherit"],
    ...options,
  });
  if (child.error || child.status !== 0)
    throw new Error("Failed to run " + program + " (exit " + child.status + ")");
}
function ctl(...args) {
  run("pg_ctl", ["-D", data, "-w", "-t", "60", ...args]);
}
mkdirSync(output, { recursive: true });
mkdirSync(data, { mode: 0o700 });
// Windows initdb 18 interprets --pwfile=- as a literal filename. Keep
// the generated test-only input outside PGDATA, in a new private directory.
const init = mkdtempSync(join(folder, ".cluster-init-"));
const input = join(init, "once");
try {
  writeFileSync(input, password + "\n", { flag: "wx", mode: 0o600 });
  try {
    run(
      "initdb",
      [
        "-D", data, "-U", "practice_test", "-A", "scram-sha-256",
        "--no-locale", "-E", "UTF8", "--pwfile=" + input,
      ],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
  } finally {
    unlinkSync(input);
  }
} finally {
  rmdirSync(init);
}
let started = false;
try {
  ctl("-l", join(folder, "postgres.log"), "-o", "-h 127.0.0.1 -p 56493", "start");
  started = true;
  const db = postgres(dbUrl, { max: 1, connect_timeout: 5 });
  try {
    const [row] = await db`show data_directory`;
    if (realpathSync(row.data_directory) !== realpathSync(data)) throw new Error("Unexpected database");
  } finally {
    await db.end();
  }
  run(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "migrate"], { stdio: "ignore" });
  console.log("PASS clean database migration");
  run(process.execPath, ["tests/suite.mjs"]);
} finally {
  if (started) ctl("-m", "fast", "stop");
}
