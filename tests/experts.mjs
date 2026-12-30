import test from "node:test";
import assert from "node:assert/strict";
import { experts, publicDirectory, registration } from "../src/experts/gateway.ts";
import { discover, profileLink } from "../src/experts/directory.ts";
import { input, origin, fixture, row, venue } from "./expert-fixture.mjs";
import { openBudget } from "../src/map/budget.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function request(data = input, headers = {}, signal) {
  return new Request("https://map.invalid/api/experts", {
    method: "POST",
    headers: {
      host: "map.invalid",
      origin: "https://map.invalid",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(data),
    signal,
  });
}
const provider = { origin, lookup: async () => Response.json(fixture) };
test("directory accepts only strict same-origin bounded searches before spending quota", async () => {
  let calls = 0;
  const run = (data, headers) =>
    experts(request(data, headers), provider, () => {
      calls++;
      return true;
    });
  for (const extra of [
    { skill: " " },
    { skill: "x".repeat(1025) },
    { skill: "<tag>" },
    { radius: 3000 },
    { center: [0, 90] },
    { center: ["2", 1] },
    { userId: "private" },
    { endpoint: origin },
  ])
    assert.equal((await run({ ...input, ...extra })).status, 400);
  for (const headers of [{ origin: "null" }, { origin }, { "sec-fetch-site": "cross-site" }])
    assert.equal((await run(input, headers)).status, 403);
  assert.equal((await run(input, { "content-type": "text/plain" })).status, 415);
  assert.equal((await experts(request(), null, () => ++calls)).status, 503);
  assert.equal(calls, 0);
});
test("synthetic projection requires separate consent, public verification, subject and range", () => {
  const select = (r = {}, v = {}, q = {}) =>
    discover({ listings: [{ ...row, ...r }], venues: [{ ...venue, ...v }] }, { ...input, ...q }, origin);
  for (const changes of [
    [{ discovery_opt_in: false }],
    [{ offers_offline: false }],
    [{ subject_names: ["Art"] }],
    [{}, { verified_public: false }],
    [{}, { point: [0, 0] }],
    [{}, { id: row.expert_id }],
  ])
    assert.deepEqual(select(...changes), []);
  for (const changes of [
    [{ email: "private" }],
    [{ point: [0, 0] }],
    [{ discovery_opt_in: undefined }],
    [{}, { kind: "home" }],
    [{}, { point: [181, 0] }],
    [{ expert_id: "../other" }],
    [{ profile_url: origin + "/other" }],
    [{ distance_m: 900 }],
    [{ display_name: "email@example.invalid" }],
  ])
    assert.throws(() => select(...changes));
  const [result] = select({}, {}, { skill: "चित्रकला" });
  assert.equal(result.distance, 211);
  assert.deepEqual(result.point, venue.point);
  assert.equal(result.profile, origin + "/expert/" + row.expert_id);
  assert.deepEqual(Object.keys(result).sort(), [
    "distance",
    "headline",
    "kind",
    "name",
    "point",
    "profile",
    "subjects",
    "venue",
  ]);
  assert.equal(select({}, { point: [-179.999, 0] }, { center: [179.999, 0] }).length, 1);
  assert.throws(() => discover({ ...fixture, listings: Array(21).fill(row) }, input, origin));
});
test("outbound directory request rounds coordinates, omits credentials, rejects redirects and unsafe URLs", async () => {
  for (const host of [
    "http://example.org",
    origin + "/other",
    origin + "?x",
    origin + "#fragment",
    "https://a@synthetic.invalid",
  ])
    assert.throws(() => profileLink(host, row.expert_id));
  assert.throws(() => publicDirectory(origin, "http://example.org"));
  let sent;
  const dir = publicDirectory(origin, origin + "/fixture", async (url, options) => {
    sent = options;
    return Response.json(fixture);
  });
  const res = await experts(
    request({ ...input, center: [73.85672, 18.52013] }, { cookie: "example=synthetic" }),
    dir,
    () => true,
  );
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.deepEqual(JSON.parse(sent.body), input);
  assert.deepEqual(sent.headers, { "Content-Type": "application/json" });
  assert.equal(sent.credentials, "omit");
  assert.equal(sent.redirect, "error");
});
test("directory failures, invalid UTF-8, response limits and cancellation are private", async () => {
  for (const body of [
    new Response("private", { status: 500 }),
    Response.json({ private: true }),
    Response.json("x".repeat(66000)),
    new Response(Uint8Array.of(255), { headers: { "content-type": "application/json" } }),
  ]) {
    const res = await experts(request(), { origin, lookup: async () => body }, () => true);
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), {});
  }
  const stop = new AbortController();
  let cancelled = false;
  const pending = experts(
    request(input, {}, stop.signal),
    {
      origin,
      lookup: (_, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            cancelled = true;
            reject(Error());
          });
          stop.abort();
        }),
    },
    () => true,
  );
  assert.equal((await pending).status, 503);
  assert.ok(cancelled);
});
test("expert admission shares a persistent budget across connections and stores no query", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "expert-budget-"));
  const a = openBudget(join(dir, "test.db")),
    b = openBudget(join(dir, "test.db"));
  t.after(() => {
    a.close();
    b.close();
    rmSync(dir, { recursive: true });
  });
  for (const connection of [a, b, a, b])
    assert.equal((await experts(request(), provider, () => !!connection.reserve(false, 1000))).status, 200);
  assert.equal((await experts(request(), provider, () => !!a.reserve(false, 1000))).status, 429);
});
test("registration pins HTTPS origin and supplies only server authorization", async () => {
  const placeholder = "x".repeat(40);
  for (const url of ["", origin + "/", "http://example.invalid", origin + "?x", origin + "#fragment"])
    assert.equal(registration(url, placeholder), null);
  assert.equal(registration(origin, ""), null);
  let valid = false;
  const registered = registration(origin, placeholder, async (url, options) => {
    valid =
      url.href === origin + "/api/nearby-experts" &&
      options.headers.get("authorization") === "Bearer " + placeholder &&
      !options.headers.has("cookie") &&
      options.redirect === "error";
    return Response.json(fixture);
  });
  const response = await experts(request(), registered, () => true);
  assert.equal(response.status, 200);
  assert.ok(valid);
  assert.equal((await response.text()).includes(placeholder), false);
});

test("delayed, failed and aborted expert admission never dispatch a lookup", async () => {
  let calls = 0;
  const directory = { origin, lookup: async () => { calls++; return Response.json(fixture); } };
  const controller = new AbortController();
  assert.equal((await experts(request(), directory, async () => false)).status, 429);
  assert.equal((await experts(request(), directory, async () => { throw Error(); })).status, 503);
  assert.equal((await experts(request(input, {}, controller.signal), directory, async () => {
    controller.abort();
    return true;
  })).status, 503);
  assert.equal(calls, 0);
});
