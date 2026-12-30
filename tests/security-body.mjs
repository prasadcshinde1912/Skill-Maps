import test from "node:test";
import assert from "node:assert/strict";
import { gateway } from "../src/auth/gateway.ts";
import { favorites } from "../src/saved/gateway.ts";
import { navigate } from "../src/map/navigation.ts";
import { readJson } from "../src/security/body.ts";

test("JSON reader rejects malformed UTF-8 and over-budget requests", async () => {
  assert.deepEqual(await readJson(new Response('{"x":1}').body, 20), {x: 1});
  await assert.rejects(readJson(new Response('{"x":1}').body, 3), /too large/);
  await assert.rejects(readJson(new Response(new Uint8Array([0xff])).body, 10));
});
test("stalled reads hit deadline without waiting for cancellation", async () => {
  let canceled = false;
  const body = new ReadableStream({cancel() {canceled = true; return new Promise(() => {});}});
  await assert.rejects(readJson(body, 20, 20), /timeout/);
  assert.equal(canceled, true);
});

test("split UTF-8 counts bytes exactly and releases stream locks on all outcomes", async () => {
  const bytes = new TextEncoder().encode('{"name":"पुणे"}');
  const stream = () => new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const valid = stream(), tooBig = stream();
  assert.deepEqual(await readJson(valid, bytes.length), { name: "पुणे" });
  await assert.rejects(readJson(tooBig, bytes.length - 1), /too large/);
  assert.equal(valid.locked || tooBig.locked, false);
  await assert.rejects(readJson(null, 10), /Missing body/);
  await assert.rejects(readJson(new Response("{").body, 10), SyntaxError);
  await assert.rejects(readJson(new Response(Uint8Array.of(0x22,0xe2)).body, 10), TypeError);
});

test("all JSON gateways reject invalid encodings and oversized bodies before any service access", async () => {
  const origin = "https://fixture.example";
  const config = { core: { origin }, google: null, mail: null };
  let calls = 0;
  const unused = () => {
    calls++;
    throw Error("Unexpected downstream call");
  };
  for (const [path, handle, limit, input] of [
    ["/api/auth/update-user", gateway(config, unused, unused), 8192, { name: "sample" }],
    ["/api/favorites", favorites(config, unused, unused), 8192,
      { action: "save", name: "sample", stamp: "a".repeat(43), approximate: false, address: "", point: [0,0] }],
    ["/api/navigation", req => navigate(req, "fixture", unused, unused), 2048, { action: "search", text: "sample" }],
  ]) {
    const json = JSON.stringify(input);
    const malformed = new TextEncoder().encode(json);
    malformed[json.indexOf("sample")] = 0xff;
    for (const body of [malformed, json.padEnd(limit + 1)]) {
      const response = await handle(new Request(origin + path, {
        method: "POST", headers: { host: "fixture.example", origin, "content-type": "application/json" }, body,
      }));
      assert.equal(response.status, 400, path);
      assert.match(response.headers.get("cache-control"), /no-store/);
    }
  }
  assert.equal(calls, 0);
});
