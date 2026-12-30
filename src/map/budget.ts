import { DatabaseSync, type StatementSync } from "node:sqlite";
import { ledger } from "./ledger.ts";

// Local Node only. All processes sharing a file must use the same ledger version.
export function openBudget(path: string) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=1000");
  const statements = new Map<string, StatementSync>();
  try {
    const store = ledger((text, ...args) => {
      let stmt = statements.get(text);
      if (!stmt) {
        stmt = db.prepare(text);
        statements.set(text, stmt);
      }
      return stmt.all(...args);
    }, (fn) => {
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
