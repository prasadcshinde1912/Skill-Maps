// Invoked only by the private, temporary PostgreSQL fixture in worker-auth.mjs.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { createServer } from "node:tls";
import { Client } from "pg";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { once } from "node:events";
export async function probe({ cert, key, port, pass, staging, localWorkerCPU }) {
  const ca = readFileSync(cert);
  const base = {
    host: "127.0.0.1",
    port,
    user: "fixture_runtime",
    database: "postgres",
    password: pass,
    enableChannelBinding: true,
    connectionTimeoutMillis: 4000,
  };
  const connect = async (ssl) => {
    const c = new Client({ ...base, ssl });
    // Observe only the negotiated mechanism from the pinned pg driver in this test.
    let mechanism;
    c.connection.once("authenticationSASLContinue", () => {
      mechanism = c.saslSession?.mechanism;
    });
    try {
      await c.connect();
      const { rows } = await c.query("SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()");
      assert.equal(rows[0].ssl, true);
      assert.equal(mechanism, "SCRAM-SHA-256-PLUS");
    } finally {
      await c.end();
    }
  };
  await connect({ ca, rejectUnauthorized: true });
  await assert.rejects(connect({ ca, servername: "other.invalid", rejectUnauthorized: true }), {
    code: "ERR_TLS_CERT_ALTNAME_INVALID",
  });
  await assert.rejects(connect({ rejectUnauthorized: true }), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" });
  console.log("Node SCRAM-SHA-256-PLUS observed, bad hostname and untrusted certificate both rejected");
  const p = randomBytes(32).toString("hex"),
    h = await hashPassword(p);
  const cpu = [];
  for (let i = 0; i < 5; i++) {
    const start = process.cpuUsage();
    assert.equal(await verifyPassword({ hash: h, password: i % 2 ? p : p + "!" }), Boolean(i % 2));
    const cost = process.cpuUsage(start);
    cpu.push(Math.round((cost.user + cost.system) / 1000));
  }
  console.log("Better Auth verify only, Node process CPU ms", cpu);
  const s = createServer({ cert: ca, key: readFileSync(key) }, (socket) => socket.end("ok"));
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  process.env.NODE_EXTRA_CA_CERTS = cert;
  const { Miniflare, convertV4MiniflareOptions } = await import("miniflare");
  // Exercise the installed workerd password implementation separately from any DB or Next cost.
  const passwordModule = readFileSync(new URL(import.meta.resolve("@better-auth/utils/password")), "utf8");
  let mf;
  try {
    mf = new Miniflare(
      convertV4MiniflareOptions({
        host: "127.0.0.1",
        compatibilityDate: staging.compatibility_date,
        compatibilityFlags: staging.compatibility_flags,
        bindings: { HASH: h, SYNTHETIC: p },
        modules: true,
        script: `${passwordModule}
        import tls from "node:tls";
        export default {
          async fetch(request, env) {
            if (request.method === "POST") {
              const candidate = (await request.text()) === "ok" ? env.SYNTHETIC : env.SYNTHETIC + "!";
              return Response.json(await verifyPassword(env.HASH, candidate));
            }
            return Response.json(await new Promise(resolve => {
              const socket = tls.connect({
                host: "127.0.0.1", port: ${s.address().port}, servername: "localhost", rejectUnauthorized: true
              }, () => {
                let certificate = "absent";
                if (typeof socket.getPeerCertificate === "function") {
                  try {
                    certificate = socket.getPeerCertificate()?.raw?.length ? "raw" : "empty";
                  } catch {
                    certificate = "unsupported";
                  }
                }
                resolve({ connected: true, certificate });
                socket.end();
              });
              socket.on("error", () => resolve({ connected: false }));
            }));
          }
        }`,
      }),
    );
    const res = await mf.dispatchFetch("http://localhost/");
    assert.equal(res.status, 200);
    const capability = await res.json();
    assert.equal(capability.connected, true);
    console.log("workerd TLS API", capability);
    const ticks = localWorkerCPU();
    const costs = [];
    for (let i = 0; i < 5; i++) {
      const before = ticks?.();
      const result = await mf.dispatchFetch("http://localhost/", {
        method: "POST",
        body: i % 2 ? "ok" : "wrong",
      });
      assert.equal(await result.json(), Boolean(i % 2));
      if (ticks) costs.push(ticks() - before);
    }
    console.log("Better Auth verify only, workerd process CPU ms", costs.length ? costs : "unavailable");
  } finally {
    await mf?.dispose();
    s.close();
  }
}
