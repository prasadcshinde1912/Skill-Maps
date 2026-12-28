import { DatabaseSync } from "node:sqlite";

// Shared across workers and restarts on one persistent local filesystem.
// Only timestamps and credit counts persist. Uncertain attempts retain their reservation.
export function openBudget(path: string) {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, at_ms INTEGER, credits INTEGER NOT NULL)",
  );
  const prune = db.prepare("DELETE FROM attempts WHERE at_ms <= ?");
  const usage = db.prepare(
    "SELECT coalesce(sum(credits),0) AS spent, count(*) FILTER (WHERE at_ms > ?) AS recent FROM attempts",
  );
  const insert = db.prepare("INSERT INTO attempts (at_ms, credits) VALUES (?, ?)");
  const settle = db.prepare("UPDATE attempts SET credits=? WHERE id=? AND at_ms=?");
  return {
    close: () => db.close(),
    reserve(routing: boolean, now = Date.now()) {
      db.exec("BEGIN IMMEDIATE");
      try {
        prune.run(now - 86400000);
        const { spent, recent } = usage.get(now - 1000)!;
        const cost = routing ? 100 : 1;
        const admitted = Number(recent) < 4 && Number(spent) + cost <= 2400;
        const row = admitted ? insert.run(now, cost) : null;
        db.exec("COMMIT");
        if (!row) return null;
        return (meters: number) => settle.run(1 + Math.floor(meters / 500000), row.lastInsertRowid, now);
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
