// Run only against Wrangler's local dry-run output. All external fetches are intercepted.
import { Miniflare, convertV4MiniflareOptions, Response } from "miniflare";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { origin as site, input, fixture } from "./expert-fixture.mjs";

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
const binding = config.durable_objects.bindings.find((b) => b.name === "REQUEST_BUDGET");
assert.ok(config.migrations.some((migration) => migration.new_sqlite_classes.includes(binding.class_name)));
assert.doesNotMatch(readFileSync(".wrangler/check/entry.js", "utf8"), /PRAGMA busy_timeout/);
const query = { action: "search", text: "Pune" };
const from = [73.85, 18.52], to = [73.88, 18.53];
const route = { action: "route", from, to, mode: "walk" };
for (const [enabled, discovery] of [[true, false], [false, false], [true, true]]) {
  let calls = 0;
  const mf = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1",
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    modules: true,
    scriptPath: ".wrangler/check/entry.js",
    bindings: {
      GEOAPIFY_API_KEY: "synthetic",
      ...(discovery && { SKILLSWAPS_ORIGIN: site, SKILLMAP_DIRECTORY_TOKEN: "x".repeat(40) }),
    },
    durableObjects: enabled ? { REQUEST_BUDGET: { className: binding.class_name, useSQLite: true } } : {},
    outboundService: async (req) => {
      calls++;
      const url = new URL(req.url);
      if (url.origin === site) return Response.json(fixture);
      assert.equal(url.hostname, "api.geoapify.com");
      if (url.pathname === "/v1/routing") return Response.json({
        features: [{
          geometry: { type: "MultiLineString", coordinates: [[from, to]] },
          properties: { mode: "walk", time: 120, distance: 3350, distance_units: "meters" },
        }],
      });
      return Response.json({ results: [{ formatted: "Pune", city: "Pune", lat: 18.52, lon: 73.85 }] });
    },
  }));
  try {
    // Match the actual loopback Host header of the local emulator.
    const origin = "https://" + (await mf.ready).host;
    const post = (body, endpoint = "navigation") => mf.dispatchFetch(origin + "/api/" + endpoint, {
      method: "POST", headers: { origin, host: new URL(origin).host, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const info = await mf.dispatchFetch(origin + "/api/experts");
    assert.equal(info.status, 200);
    assert.deepEqual(await info.json(), { origin: discovery ? site : null });
    if (discovery) {
      assert.equal((await post(route)).status, 200);
      const experts = await post(input, "experts");
      assert.equal(experts.status, 200);
      assert.equal((await experts.json()).results.length, 1);
      assert.equal(calls, 2);
      console.log("route settlement and configured discovery passed");
      continue;
    }
    assert.equal((await post(input, "experts")).status, 503);
    const results = await Promise.all(Array.from({ length: 6 }, () => post(query)));
    const statuses = results.map((r) => r.status).sort();
    console.log("binding", enabled, "statuses", statuses, "outbound", calls);
    assert.deepEqual(statuses, enabled ? [200,200,200,200,429,429] : Array(6).fill(503));
    assert.equal(calls, enabled ? 4 : 0);
  } finally {
    await mf.dispose();
  }
}
