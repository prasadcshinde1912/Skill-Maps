import "server-only";
import { remoteReservation, type BudgetNamespace, type Scope } from "./admission.ts";
import type { openBudget } from "./budget.ts";

const local = new Map<Scope, ReturnType<typeof openBudget>>();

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
  const { openNodeBudget } = await import("./budget.ts");
  let store = local.get(scope);
  if (!store) {
    store = openNodeBudget(scope, process.env.SKILLMAP_BUDGET_DIR, process.env.SKILLMAP_STANDALONE === "1");
    local.set(scope, store);
  }
  return store.reserve(routing);
}
