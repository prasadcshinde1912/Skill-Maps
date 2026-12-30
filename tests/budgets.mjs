import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { Miniflare } from "miniflare";
import { openBudget } from "../src/map/budget.ts";
import { remoteReservation } from "../src/map/admission.ts";
import { ledger, maxRouteMeters } from "../src/map/ledger.ts";

test("maximum route holds 101 credits and cannot settle twice or above the cap", (t) => {
  const db = openBudget(":memory:");
  t.after(db.close);
  for (let i = 0; i < 2299; i++) assert.ok(db.reserve(false, i * 1000));
  const settle = db.reserve(true, 2300000);
  assert.ok(settle);
  assert.equal(db.reserve(false, 2301000), null);
  for (const invalid of [0, -1, NaN, Infinity, maxRouteMeters + 1]) assert.throws(() => settle(invalid));
  settle(maxRouteMeters);
  assert.throws(() => settle(1));
  assert.equal(db.reserve(false, 2302000), null);
  assert.ok(db.reserve(false, 86400000));
  assert.equal(db.reserve(false, 86400000), null);
});

test("100 remaining credits cannot admit a route; expiry, refunds and late tickets are isolated", (t) => {
  const db = openBudget(":memory:");
  t.after(db.close);
  const stale = db.reserve(true, 0);
  for (let i = 1; i <= 2199; i++) assert.ok(db.reserve(false, i * 1000));
  assert.equal(db.reserve(true, 2200000), null);
  const settle = db.reserve(true, 86400000);
  assert.throws(() => stale(1));
  settle(500000);
  assert.ok(db.reserve(true, 86400000));
  assert.throws(() => settle(1));
});

test("ledger adopts earlier attempts once and rolls back partial writes", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE attempts (id INTEGER PRIMARY KEY, at_ms INTEGER, credits INTEGER NOT NULL); INSERT INTO attempts VALUES(7,0,2299)");
  const store = ledger((sql, ...args) => db.prepare(sql).all(...args), (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  });
  db.exec("CREATE TRIGGER fault BEFORE INSERT ON attempts BEGIN SELECT RAISE(ABORT,'simulated failure'); END");
  assert.throws(() => store.reserve(true, 0));
  db.exec("DROP TRIGGER fault");
  assert.equal(store.reserve(true, 0), 8);
  assert.equal(store.reserve(false, 0), null);
  assert.equal(store.settle(8, 499999), true);
  assert.equal(store.reserve(true, 0), null);
  assert.ok(store.reserve(false, 0));
});

test("RPC rejects missing bindings, corrupt tickets and failed settlements", async () => {
  await assert.rejects(remoteReservation(undefined, "navigation", false));
  const mock = (id) => ({ getByName: () => ({ reserve: async () => id, settle: async () => false }) });
  for (const id of [0, -1, 1.5, undefined, true]) await assert.rejects(remoteReservation(mock(id), "experts", false));
  assert.equal(await remoteReservation(mock(null), "navigation", false), null);
  const settle = await remoteReservation(mock(1), "navigation", true);
  await assert.rejects(settle(100));
});

test("workerd serializes competing RPCs, isolates scopes and admits only one settlement", async (t) => {
  const modules = {};
  for (const path of ["workers/budget.ts", "src/map/ledger.ts"]) {
    modules[path] = { type: "esm", contents: stripTypeScriptTypes(readFileSync(path, "utf8")) };
  }
  const mf = new Miniflare({
    host: "127.0.0.1",
    workers: [{ config: {
      name: "test",
      compatibilityDate: "2026-12-01",
      manifest: { mainModule: "workers/budget.ts", modulesRoot: process.cwd(), modules },
      env: { REQUEST_BUDGET: { type: "durable-object", worker: "test", exportName: "RequestBudget" } },
      exports: { RequestBudget: { type: "durable-object", storage: "sqlite" } },
    } }],
  });
  t.after(() => mf.dispose());
  const binding = await mf.getDurableObjectNamespace("REQUEST_BUDGET", "test");
  const burst = (scope) => Promise.all(Array.from({ length: 12 }, () => remoteReservation(binding, scope, scope === "navigation")));
  const routes = (await burst("navigation")).filter(Boolean);
  assert.equal(routes.length, 4);
  assert.equal((await burst("experts")).filter(Boolean).length, 4);
  const outcomes = await Promise.allSettled([routes[0](500000), routes[0](6000)]);
  assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
});

test("a stalled RPC is bounded and never retried", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const namespace = { getByName: () => ({
    reserve: () => { attempts++; return new Promise(() => {}); },
  }) };
  const pending = remoteReservation(namespace, "navigation", true);
  t.mock.timers.tick(2000);
  await assert.rejects(pending, /timeout/);
  assert.equal(attempts, 1);
});
