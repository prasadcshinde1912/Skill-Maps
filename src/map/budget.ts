import { DatabaseSync, type StatementSync } from "node:sqlite";
import { lstatSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Scope } from "./admission.ts";
import { ledger } from "./ledger.ts";

// Node only. All processes sharing a file must use the same ledger version.
export function openNodeBudget(scope: Scope, directory: string | undefined, standalone: boolean) {
  const filename = "." + scope + ".db";
  if (directory === undefined && !standalone) return openBudget(filename);
  if (!directory || !isAbsolute(directory)) throw Error("Persistent budget directory required");
  return openBudget(join(directory, filename), true);
}

export function openBudget(path: string, existing = false) {
  // A missing mount or a new release directory must never grant a fresh allowance.
  const file = existing ? lstatSync(path, { bigint: true }) : null;
  if (file && (!file.isFile() || !file.size)) throw Error("Missing budget ledger");
  function checkFile() {
    if (!file) return;
    const current = lstatSync(path, { bigint: true });
    if (current.dev !== file.dev || current.ino !== file.ino || !current.size)
      throw Error("Budget ledger replaced");
  }
  const db = new DatabaseSync(path);
  const statements = new Map<string, StatementSync>();
  try {
    db.exec("PRAGMA busy_timeout=1000");
    if (existing) {
      checkFile();
      const ready = db.prepare(`SELECT 1 FROM balance WHERE id=1
        AND spent=(SELECT coalesce(sum(credits),0) FROM attempts)
        AND seq>=(SELECT coalesce(max(id),0) FROM attempts)`).get();
      if (!ready) throw Error("Invalid persistent budget");
    }
    const store = ledger((text, ...args) => {
      let stmt = statements.get(text);
      if (!stmt) {
        stmt = db.prepare(text);
        statements.set(text, stmt);
      }
      return stmt.all(...args);
    }, (fn) => {
      checkFile();
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
    return {
      close: () => db.close(),
      reserve(routing: boolean, now?: number) {
        const id = store.reserve(routing, now);
        if (id === null) return null;
        return (meters: number) => {
          if (!store.settle(id, meters)) throw Error("Reservation unavailable");
        };
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
