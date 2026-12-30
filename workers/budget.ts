import { DurableObject } from "cloudflare:workers";
import { ledger } from "../src/map/ledger.ts";

// Binding-only RPC. There is no public HTTP handler or caller-supplied clock.
export class RequestBudget extends DurableObject {
  private readonly store = ledger(
    (sql, ...values) => this.ctx.storage.sql.exec(sql, ...values).toArray(),
    (fn) => this.ctx.storage.transactionSync(fn),
  );

  reserve(routing: boolean) {
    return this.store.reserve(routing);
  }

  settle(ticket: number, meters: number) {
    return this.store.settle(ticket, meters);
  }
}
