import "server-only";
import { after } from "next/server";
import { Pool } from "pg";
import { configuration } from "./config.ts";
import { renderAccountRequest } from "./render-origin.ts";
import { deliver } from "./mail.ts";
import { accountScope, handleAccount } from "./scope.ts";

const worker =
  process.env.SKILLMAP_WORKERS_BUILD === "1" || globalThis.navigator?.userAgent === "Cloudflare-Workers";
const shared = globalThis as typeof globalThis & { skillMapPool?: Pool; skillMapActivePools?: number };
let nodeScope: ReturnType<typeof accountScope> | undefined;
let mailRetryAt = 0;

function openPool(database: string) {
  const url = new URL(database);
  // pg URL flags can override the TLS options. Always verify the server certificate.
  url.search = "";
  const pool = new Pool({
    connectionString: url.href,
    ssl: { rejectUnauthorized: true },
    enableChannelBinding: true,
    max: worker ? 1 : 4,
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 15000,
    query_timeout: 10000,
    allowExitOnIdle: true,
  });
  pool.on("error", (error) => {
    // pg-cloudflare may report a redundant close after PostgreSQL accepts Terminate.
    if (worker && pool.ending && error.message === "This socket has been closed.") return;
    console.error("Idle database connection interrupted");
  });
  return pool;
}

export function accountHandler(endpoint: "auth" | "favorites") {
  return async (request: Request) => {
    const canonical = renderAccountRequest(request, process.env);
    if (!canonical) return Response.json({error:"Request declined"},{status:403,
      headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
    let reserved = false;
    function create() {
      const config = configuration(process.env);
      const core = config.core;
      return accountScope(
        config,
        () => {
          if (!core) throw Error("Accounts unavailable");
          if (!worker) return (shared.skillMapPool ??= openPool(core.database));
          // Only the count crosses requests. Never share sockets or queue I/O across Workers events.
          if ((shared.skillMapActivePools ?? 0) >= 4) throw Error("Database busy");
          const pool = openPool(core.database);
          shared.skillMapActivePools = (shared.skillMapActivePools ?? 0) + 1;
          reserved = true;
          return pool;
        },
        async (message) => {
          const mail = config.mail;
          if (!mail || !core) return;
          const { origin } = core;
          // Deletion has an authenticated owner, unlike public recovery.
          // Await provider acceptance before reporting a code request; failures
          // invalidate the challenge in the deletion gateway.
          if (message.kind === "delete-account") {
            const result = await deliver(mail, origin, message);
            if (result !== "accepted") {
              mailRetryAt = Date.now() + 60000;
              throw Error("Deletion verification unavailable");
            }
            return;
          }

          after(async () => {
            const result = await deliver(mail, origin, message);
            if (result !== "accepted") {
              mailRetryAt = Date.now() + 60000;
              console.error("Account notification:", result);
            }
          });
        },
        () => Date.now() >= mailRetryAt,
        process.env.AUTH_REFILL_FACTOR,
      );
    }
    try {
      const scope = worker ? create() : (nodeScope ??= create());
      return await handleAccount(scope, endpoint, canonical, worker);
    } finally {
      if (reserved) shared.skillMapActivePools = shared.skillMapActivePools! - 1;
    }
  };
}
