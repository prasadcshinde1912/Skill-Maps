import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openBudget, openNodeBudget } from "../src/map/budget.ts";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "skillmap-ledgers-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, ".navigation.db") };
}

test("standalone Node never initializes a missing or inconsistent quota", (t) => {
  const { dir, file } = fixture(t);
  for (const path of [undefined, "", ".", dir]) {
    assert.throws(() => openNodeBudget("navigation", path, true));
  }
  assert.equal(existsSync(file), false);
  writeFileSync(file, "");
  assert.throws(() => openNodeBudget("navigation", dir, true));
  openBudget(file).close();
  const db = new DatabaseSync(file);
  db.exec("UPDATE balance SET spent=12");
  db.close();
  assert.throws(() => openNodeBudget("navigation", dir, true));
});

test("standalone Node reopens the same ledger and rejects replacement during a reservation", (t) => {
  const { dir, file } = fixture(t);
  openBudget(file).close();
  const now = 100000;
  const first = openNodeBudget("navigation", dir, true);
  try {
    for (let i = 0; i < 4; i++) assert.ok(first.reserve(true, now));
  } finally {
    first.close();
  }
  const next = openNodeBudget("navigation", dir, true);
  try {
    assert.equal(next.reserve(false, now), null);
    assert.throws(() => openNodeBudget("experts", dir, true));
    const settle = next.reserve(true, now + 1001);
    assert.ok(settle);
    renameSync(file, file + ".old");
    openBudget(file).close();
    assert.throws(() => next.reserve(false, now + 2000), /replaced/);
    assert.throws(() => settle(100), /replaced/);
  } finally {
    next.close();
  }
});

test("two Node releases share admission without a working-directory fallback", (t) => {
  const { dir, file } = fixture(t);
  const moduleUrl = new URL("../src/map/requestBudget.ts", import.meta.url).href;
  const release = (directory) => {
    const cwd = mkdtempSync(join(dir, "release-"));
    const script = `import { reserve } from ${JSON.stringify(moduleUrl)};
      try { console.log(typeof await reserve("navigation", true)); }
      catch { console.log("denied"); }`;
    const result = execFileSync(
      process.execPath,
      ["--conditions=react-server", "--input-type=module", "-e", script],
      {
        cwd,
        env: { SKILLMAP_STANDALONE: "1", SKILLMAP_BUDGET_DIR: directory },
        encoding: "utf8",
        stdio: "pipe",
      },
    );
    assert.equal(existsSync(join(cwd, ".navigation.db")), false);
    return result.trim();
  };
  assert.equal(release(undefined), "denied");
  assert.equal(release(dir), "denied");
  openBudget(file).close();
  assert.equal(release(dir), "function");
  assert.equal(release(dir), "function");
  const db = new DatabaseSync(file);
  assert.equal(db.prepare("SELECT spent FROM balance").get().spent, 202);
  db.close();
});

test("a missing standalone volume stops a valid navigation request before transport", async (t) => {
  const { navigate } = await import("../src/map/navigation.ts");
  const { dir } = fixture(t);
  let calls = 0;
  const response = await navigate(
    new Request("https://local.invalid/api/navigation", {
      method: "POST",
      headers: { host: "local.invalid", origin: "https://local.invalid", "content-type": "application/json" },
      body: JSON.stringify({ action: "search", text: "Pune" }),
    }),
    "synthetic",
    (routing) => openNodeBudget("navigation", join(dir, "unmounted"), true).reserve(routing),
    async () => {
      calls++;
      throw Error("Unexpected upstream call");
    },
  );
  assert.equal(response.status, 503);
  assert.equal(calls, 0);
});
