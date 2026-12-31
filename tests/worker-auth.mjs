// Local-only integration. No external database URL, OAuth or mail transport.
import { input } from "./expert-fixture.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { configuration } from "../src/auth/config.ts";
import { accountScope, handleAccount } from "../src/auth/scope.ts";

function localWorkerCPU() {
  try {
    const read = (path) => readFileSync(path, "utf8").trim();
    const children = read(`/proc/self/task/${process.pid}/children`).split(" ").filter(Boolean);
    const workers = children.filter((id) => read(`/proc/${id}/comm`) === "workerd");
    if (workers.length !== 1) return;
    const hz = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }));
    return () => {
      const stats = read(`/proc/${workers[0]}/stat`).split(" ");
      return ((Number(stats[13]) + Number(stats[14])) * 1000) / hz;
    };
  } catch {
    return;
  }
}
const transportOnly = process.argv.includes("--transport");
const scram = transportOnly || process.argv.includes("--scram");
const staging = JSON.parse(readFileSync("wrangler.staging.jsonc"));
const local = JSON.parse(readFileSync("wrangler.jsonc"));
assert.notEqual(staging.name, local.name);
assert.equal(staging.workers_dev || staging.preview_urls || staging.upload_source_maps, false);
assert.equal(staging.vars.SKILLMAP_STANDALONE, "1");
for (const key of [
  "main",
  "compatibility_flags",
  "compatibility_date",
  "durable_objects",
  "migrations",
  "assets",
])
  assert.deepEqual(staging[key], local[key]);

const bin =
  process.env.SKILLMAP_TEST_PG_BIN || execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
const run = (cmd, ...args) =>
  execFileSync(join(bin, cmd), args, {
    env: { PATH: process.env.PATH, LC_ALL: "C" },
    stdio: "pipe",
  });
run("initdb", "--version");
const dir = mkdtempSync(join(tmpdir(), "skillmap-worker-"));
const data = join(dir, "pg");
const cert = join(dir, "localhost.crt");
const key = join(dir, "localhost.key");
const secret = () => randomBytes(36).toString("base64url");
const pass = secret();
const server = createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const owner = new Pool({ host: dir, port, user: "fixture", database: "postgres", ssl: false, max: 1 });
let started = false,
  mf;
try {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  run("initdb", "-D", data, "-U", "fixture", "-A", "trust", "-E", "UTF8");
  // The admin role is reachable only on a private Unix socket. The test login requires TLS.
  writeFileSync(
    join(data, "pg_hba.conf"),
    `local all fixture trust\nhostssl postgres fixture_runtime 127.0.0.1/32 ${scram ? "scram-sha-256" : "password"}\n`,
  );
  run(
    "pg_ctl",
    "-D",
    data,
    "-l",
    join(dir, "log"),
    "-o",
    `-h 127.0.0.1 -k ${dir} -p ${port} -c ssl=on -c ssl_cert_file=${cert} -c ssl_key_file=${key}`,
    "-w",
    "start",
  );
  started = true;
  assert.equal((await owner.query("show data_directory")).rows[0].data_directory, data);
  if (transportOnly) {
    await owner.query(`CREATE ROLE fixture_runtime LOGIN PASSWORD '${pass}'`);
    const { probe } = await import("./transport-probe.mjs");
    await probe({ cert, key, port, pass, staging, localWorkerCPU });
  } else {
    await checkAccounts();
  }
} finally {
  try {
    await mf?.dispose();
    await owner.end();
  } finally {
    if (started) run("pg_ctl", "-D", data, "-m", "fast", "-w", "stop");
    rmSync(dir, { recursive: true, force: true });
  }
}

async function checkAccounts() {
  await migrate(drizzle(owner), { migrationsFolder: "drizzle" });
  await owner.query(`CREATE ROLE fixture_runtime LOGIN PASSWORD '${pass}';
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "user", session, account, verification TO fixture_runtime;
    GRANT SELECT, INSERT, UPDATE ON auth_budget TO fixture_runtime;
    GRANT EXECUTE ON FUNCTION public.admit_auth(integer,integer,integer,integer,integer,integer) TO fixture_runtime;
    GRANT SELECT, INSERT, DELETE, UPDATE(name, updated_at) ON favorite TO fixture_runtime;
    GRANT SELECT, INSERT, UPDATE(full_at) ON favorite_budget TO fixture_runtime;`);
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const httpPort = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const origin = "https://localhost:" + httpPort;
  const env = {
    NODE_ENV: "production",
    BETTER_AUTH_SECRET: secret(),
    BETTER_AUTH_URL: origin,
    DATABASE_URL: ["postgresql:", "//fixture_runtime:", pass, "@127.0.0.1:", port, "/postgres"].join(""),
  };
  const config = configuration({
    ...env,
    RESEND_API_KEY: ["re", secret()].join("_"),
    EMAIL_FROM: "test@example.org",
  });
  assert.ok(config.core);
  const messages = [],
    pools = [];
  function open() {
    const pool = new Pool({
      host: "127.0.0.1",
      port,
      user: "fixture_runtime",
      database: "postgres",
      password: pass,
      ssl: { ca: readFileSync(cert), rejectUnauthorized: true },
      enableChannelBinding: true,
      max: 1,
      connectionTimeoutMillis: 3000,
    });
    pools.push(pool);
    return pool;
  }
  const scope = () =>
    accountScope(
      config,
      open,
      async (msg) => {
        messages.push(msg);
      },
      () => true,
    );
  const req = (base, action, body, cookie = "") =>
    new Request(base + "/api/" + action, {
      method: body ? "POST" : "GET",
      headers: { cookie, origin: base, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const call = async (action, body, cookie) => {
    const count = pools.length;
    const response = await handleAccount(
      scope(),
      action === "favorites" ? "favorites" : "auth",
      req(origin, action, body, cookie),
      true,
    );
    assert.ok(pools.length - count <= 1);
    assert.ok(pools.slice(count).every((pool) => pool.ended && pool.totalCount === 0));
    return response;
  };
  const user = { email: "synthetic@example.org", password: secret() };
  const cookie = (r) =>
    r.headers
      .getSetCookie()
      .map((h) => h.split(";")[0])
      .join("; ");
  const failed = {
    ...scope(),
    auth: async () => {
      throw Error("fixture");
    },
  };
  let closed = false;
  const cleanup = failed.close;
  failed.close = async () => {
    await cleanup();
    closed = true;
  };
  await assert.rejects(handleAccount(failed, "auth", req(origin, "auth/status"), true), /fixture/);
  assert.ok(closed);
  assert.equal((await call("auth/status")).status, 200);
  assert.equal((await call("auth/sign-in/email", {})).status, 400);
  assert.equal(pools.length, 0);
  assert.equal((await call("auth/sign-up/email", { ...user, name: "Synthetic" })).status, 202);
  assert.equal((await call("auth/verify-email", { token: messages.at(-1).token })).status, 200);
  const cpu = process.cpuUsage();
  const login = await call("auth/sign-in/email", user);
  const spent = process.cpuUsage(cpu);
  console.log("Local Node process CPU for successful sign-in (ms)", (spent.user + spent.system) / 1000);
  assert.equal(login.status, 200);
  assert.ok(
    /Secure/i.test(login.headers.get("set-cookie")) && /HttpOnly/i.test(login.headers.get("set-cookie")),
  );
  const session = cookie(login);
  const previousCount = pools.length;
  const shared = scope();
  try {
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await handleAccount(shared, "auth", req(origin, "auth/account", undefined, session), false)).status,
        200,
      );
    assert.equal(pools.length, previousCount + 1);
    assert.equal(pools.at(-1).ended, false);
  } finally {
    await shared.close();
  }
  const list = await call("favorites", { action: "list" }, session);
  assert.equal(list.status, 200);
  assert.equal(
    (
      await call(
        "favorites",
        {
          action: "save",
          name: "Test",
          address: "",
          approximate: false,
          point: [0, 0],
          stamp: (await list.json()).stamp,
        },
        session,
      )
    ).status,
    200,
  );
  assert.equal((await call("auth/request-password-reset", { email: user.email })).status, 202);
  assert.equal(messages.at(-1).kind, "reset");
  assert.ok(pools.every((pool) => pool.ended));
  console.log(
    "Isolated TLS PostgreSQL passed signup, verification, login, session reuse, Favorites, reset request and cleanup",
  );
  process.env.NODE_EXTRA_CA_CERTS = cert;
  const { Miniflare, convertV4MiniflareOptions } = await import("miniflare");
  mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: httpPort,
      modules: true,
      scriptPath: ".wrangler/check/entry.js",
      compatibilityDate: staging.compatibility_date,
      compatibilityFlags: staging.compatibility_flags,
      bindings: {
        ...env,
        ...staging.vars,
        SKILLSWAPS_ORIGIN: "https://example.org",
        SKILLMAP_DIRECTORY_TOKEN: secret(),
      },
      durableObjects: { REQUEST_BUDGET: { className: "RequestBudget", useSQLite: true } },
    }),
  );
  const dispatch = async (action, body, token) => {
    // Next normalizes loopback in request.url. The expert gateway checks the literal Host header.
    const base = action === "experts" ? "https://" + (await mf.ready).host : origin;
    const request = req(base, action, body, token);
    return mf.dispatchFetch(request.url, {
      method: request.method,
      headers: { ...Object.fromEntries(request.headers), host: new URL(base).host },
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  assert.deepEqual(await (await dispatch("experts")).json(), { origin: null });
  assert.equal((await dispatch("experts", input)).status, 503);
  const status = await (await dispatch("auth/status")).json();
  assert.equal(status.session, true);
  assert.equal(status.signup, false);
  const account = await dispatch("auth/account", undefined, session);
  console.log("workerd session check", account.status);
  assert.equal(
    account.status,
    200,
    scram ? "Worker SCRAM channel binding unavailable" : "Worker session unavailable",
  );
  // Linux process ticks are coarse. Count only our own workerd child, never the host.
  const workerCPU = localWorkerCPU();
  const before = workerCPU?.();
  const start = performance.now();
  const result = await dispatch("auth/sign-in/email", user);
  if (before !== undefined) console.log("Local workerd process CPU delta (ms)", workerCPU() - before);
  console.log("workerd login status", result.status, "wall ms", Math.round(performance.now() - start));
  assert.equal(result.status, 200);
  const token = cookie(result);
  assert.ok(token);
  assert.ok(
    /Secure/i.test(result.headers.get("set-cookie")) && /HttpOnly/i.test(result.headers.get("set-cookie")),
  );
  assert.equal((await dispatch("auth/sign-in/email", { ...user, password: secret() })).status, 401);
  const reads = await Promise.all(
    Array.from({ length: 4 }, () => dispatch("auth/account", undefined, token)),
  );
  assert.deepEqual(
    reads.map((r) => r.status),
    [200, 200, 200, 200],
  );
  const saved = await dispatch("favorites", { action: "list" }, token);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).places.length, 1);
  assert.equal((await dispatch("auth/sign-out", {}, token)).status, 200);
  assert.equal((await dispatch("auth/account", undefined, token)).status, 401);
  assert.equal(
    (await owner.query("select count(*) from pg_stat_activity where usename='fixture_runtime'")).rows[0]
      .count,
    "0",
  );
  console.log("Staging Worker account, Favorites, revocation and connection cleanup passed");
  await owner.query(
    "REVOKE EXECUTE ON FUNCTION public.admit_auth(integer,integer,integer,integer,integer,integer) FROM fixture_runtime",
  );
  assert.equal((await dispatch("auth/sign-in/email", user)).status, 503);
  assert.equal((await dispatch("auth/account", undefined, session)).status, 200);
  console.log("Admission failure closed and next request recovered");
}
