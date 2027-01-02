import { Pool } from "pg";
import type { Scope, Settle } from "./admission.ts";
import { maxRouteMeters } from "./ledger.ts";

type Query = (statement: string, args: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Free PostgreSQL computes can take several seconds to wake. Allow a bounded
// connection wait, while retaining short SQL execution limits and fail-closed
// behavior if an operation's outcome is uncertain. No keepalive or retry.
export const POSTGRES_BUDGET_DEADLINE_MS = 8000;
const CONNECTION_TIMEOUT_MS = 6000;
async function bounded<T>(call: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([call, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("Budget timeout")), POSTGRES_BUDGET_DEADLINE_MS);
    })]);
  } finally { clearTimeout(timer); }
}

// The runtime only executes two fixed SQL functions; never creates, resets,
// or directly reads/writes tables. An uncertain outcome is never retried.
export function postgresBudget(query: Query) {
  return async (scope: Scope, routing: boolean): Promise<Settle | null> => {
    if (!["navigation","experts"].includes(scope) || typeof routing !== "boolean") throw Error("Invalid budget request");
    const result = await bounded(query("SELECT public.reserve_request_budget($1,$2) AS ticket",[scope,routing]));
    if (result.rows.length !== 1) throw Error("Invalid budget response");
    const ticket = result.rows[0].ticket;
    if (ticket === null) return null;
    if (typeof ticket !== "string" || !uuid.test(ticket)) throw Error("Invalid budget response");
    return async meters => {
      if (!routing || !Number.isFinite(meters) || meters <= 0 || meters > maxRouteMeters) throw Error("Invalid settlement");
      const settled = await bounded(query("SELECT public.settle_request_budget($1,$2,$3) AS settled",[scope,ticket,meters]));
      if (settled.rows.length !== 1 || settled.rows[0].settled !== true) throw Error("Settlement failed");
    };
  };
}
export function budgetConnection(raw: string | undefined, accountUrl?: string) {
  let url: URL;
  try {url = new URL(raw ?? "");} catch {throw Error("Budget database configuration required");}
  if (!["postgres:","postgresql:"].includes(url.protocol) || !url.username || !url.password || !url.hostname ||
      url.pathname.length < 2 || url.hash ||
      [...url.searchParams.keys()].some(k=> !["sslmode","channel_binding"].includes(k)) ||
      ![null,"require","verify-full"].includes(url.searchParams.get("sslmode")) ||
      ![null,"require","prefer"].includes(url.searchParams.get("channel_binding"))) throw Error("Invalid budget database configuration");
  if (accountUrl) {
    let account: URL;
    try {account = new URL(accountUrl);} catch {throw Error("Invalid account database configuration");}
    if (decodeURIComponent(account.username) === decodeURIComponent(url.username)) throw Error("Separate budget database runtime role required");
  }
  // pg's URL options may override TLS configuration. Strip known options and
  // set certificate verification + channel binding explicitly.
  url.search = "";
  return url.href;
}

export function openPostgresBudget(raw: string | undefined, accountUrl?: string) {
  const pool = new Pool({
    connectionString: budgetConnection(raw, accountUrl),
    ssl: {rejectUnauthorized:true},
    enableChannelBinding: true,
    max:2,
    idleTimeoutMillis:10000,
    connectionTimeoutMillis:CONNECTION_TIMEOUT_MS,
    statement_timeout:1500,
    query_timeout:1800,
    allowExitOnIdle:true,
  });
  pool.on("error", ()=>console.error("Budget database connection interrupted"));
  const reserve = postgresBudget((statement,args) => {
    if (pool.waitingCount >= 2) throw Error("Budget database busy");
    return pool.query(statement,args);
  });
  return {reserve, close:()=>pool.end()};
}
