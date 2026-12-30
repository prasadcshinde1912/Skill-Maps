// One ledger per provider quota. Persist no addresses, coordinates or identities.
export const maxRouteMeters = 50_000_000;
const day = 86_400_000;
const credits = (meters: number) => 1 + Math.floor(meters / 500_000);
const hold = credits(maxRouteMeters);
type Row = Record<string, unknown>;
type Sql = (statement: string, ...values: number[]) => Row[];
type Transaction = <T>(fn: () => T) => T;

function integer(n: unknown) {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw Error("Invalid budget state");
  return n;
}

export function ledger(sql: Sql, transaction: Transaction) {
  transaction(() => {
    sql("CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, at_ms INTEGER, credits INTEGER NOT NULL)");
    sql("CREATE INDEX IF NOT EXISTS attempts_time ON attempts(at_ms)");
    sql("CREATE TABLE IF NOT EXISTS balance (id INTEGER PRIMARY KEY CHECK(id=1), spent INTEGER NOT NULL CHECK(spent>=0), seq INTEGER NOT NULL)");
    // Seed once from any outstanding local reservations. Never reset on restart or eviction.
    if (!sql("SELECT 1 FROM balance WHERE id=1").length)
      sql("INSERT INTO balance SELECT 1, coalesce(sum(credits),0), coalesce(max(id),0) FROM attempts");
  });

  function state() {
    const [row] = sql("SELECT spent,seq FROM balance WHERE id=1");
    return { spent: integer(row.spent), seq: integer(row.seq) };
  }
  function update(spent: number, seq: number) {
    sql("UPDATE balance SET spent=?,seq=? WHERE id=1", integer(spent), integer(seq));
  }
  return {
    reserve(routing: boolean, now = Date.now()) {
      if (typeof routing !== "boolean") throw Error("Invalid reservation");
      integer(now);
      return transaction(() => {
        const { spent, seq } = state();
        const expired = sql("DELETE FROM attempts WHERE at_ms<=? RETURNING credits", now - day);
        const used = integer(expired.reduce((sum, row) => sum - integer(row.credits), spent));
        const cost = routing ? hold : 1;
        if (used + cost > 2400 || sql("SELECT 1 FROM attempts WHERE at_ms>? LIMIT 4", now - 1000).length >= 4) {
          if (expired.length) update(used, seq);
          return null;
        }
        update(used + cost, seq + 1);
        sql("INSERT INTO attempts(id,at_ms,credits) VALUES (?,?,?)", seq + 1, now, cost);
        return seq + 1;
      });
    },
    settle(id: number, meters: number) {
      integer(id);
      if (!Number.isFinite(meters) || meters <= 0 || meters > maxRouteMeters) throw Error("Invalid distance");
      return transaction(() => {
        const { spent, seq } = state();
        const cost = credits(meters);
        // Retire the ticket even at full cost. Replays and expired tickets cannot refund later rows.
        const changed = sql("UPDATE attempts SET id=?,credits=? WHERE id=? AND credits=? RETURNING id",
          seq + 1, cost, id, hold);
        if (!changed.length) return false;
        update(spent - hold + cost, seq + 1);
        return true;
      });
    },
  };
}
