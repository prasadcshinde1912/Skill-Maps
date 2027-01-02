import "server-only";
import { remoteReservation, type BudgetNamespace, type Scope } from "./admission.ts";
import type { openBudget } from "./budget.ts";

const local = new Map<Scope, ReturnType<typeof openBudget>>();
let postgres: { connection: string; store: ReturnType<typeof import("./postgresBudget.ts").openPostgresBudget> } | undefined;

export async function reserve(scope: Scope, routing: boolean) {
  if (process.env.SKILLMAP_WORKERS_BUILD === "1") {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = getCloudflareContext();
    const binding = (env as { REQUEST_BUDGET?: BudgetNamespace }).REQUEST_BUDGET;
    if (!binding) throw Error("Missing budget binding");
    return remoteReservation(binding, scope, routing);
  }
  // A mispackaged Worker must never create an ephemeral quota on its filesystem.
  if (globalThis.navigator?.userAgent === "Cloudflare-Workers") throw Error("Incorrect Worker build");
  const backend = process.env.SKILLMAP_BUDGET_BACKEND;
  const standalone = process.env.SKILLMAP_STANDALONE === "1";
  if ((postgres && backend !== "postgres") || (local.size && backend === "postgres"))
    throw Error("Budget backend changed; restart required");
  if (backend === "postgres") {
    if (!standalone || process.env.SKILLMAP_BUDGET_DIR) throw Error("PostgreSQL budget requires standalone mode without SQLite directory");
    const { budgetConnection, openPostgresBudget } = await import("./postgresBudget.ts");
    const connection = budgetConnection(process.env.SKILLMAP_BUDGET_DATABASE_URL, process.env.DATABASE_URL);
    if (postgres && postgres.connection !== connection) throw Error("Budget configuration changed; restart required");
    postgres ??= {connection, store:openPostgresBudget(connection, process.env.DATABASE_URL)};
    return postgres.store.reserve(scope,routing);
  }
  if ((backend !== undefined && backend !== "sqlite") || process.env.SKILLMAP_BUDGET_DATABASE_URL !== undefined)
    throw Error("Invalid budget backend");
  const { openNodeBudget } = await import("./budget.ts");
  let store = local.get(scope);
  if (!store) {
    store = openNodeBudget(scope, process.env.SKILLMAP_BUDGET_DIR, standalone);
    local.set(scope, store);
  }
  return store.reserve(routing);
}
