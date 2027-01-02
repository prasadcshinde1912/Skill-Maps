import type { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema.ts";
import type { Config } from "./config.ts";
import type { Send } from "./mail.ts";
import { createService } from "./service.ts";
import { postgresLimiter, type Limiter } from "./limits.ts";
import { gateway } from "./gateway.ts";
import { accountDeletion } from "./deletion.ts";
import { favorites } from "../saved/gateway.ts";

// Everything that can retain a database handle belongs to the same lifetime.
export function accountScope(
  config: Config,
  open: () => Pool,
  send: Send,
  mailAvailable: () => boolean,
  refill?: string,
) {
  let client: Pool | undefined;
  // pg-pool removes idle clients from its count before client.end() completes.
  // Track the actual socket lifetime too, including clients discarded after a query error.
  const draining = new Set<Promise<void>>();
  function track(pool: Pool) {
    pool.on("connect", (connection) => {
      const ended = new Promise<void>((resolve) => connection.once("end", resolve));
      draining.add(ended);
      void ended.then(() => draining.delete(ended));
    });
    return pool;
  }
  let service: ReturnType<typeof createService> | undefined;
  let limiter: Limiter | undefined;
  let closed = false;
  function pool() {
    if (closed || !config.core) throw Error("Accounts unavailable");
    client ??= track(open());
    if (client.waitingCount >= 4) throw Error("Database busy");
    return client;
  }
  const database = () => drizzle(pool(), { schema });
  const auth = () => (service ??= createService(database(), config, send));
  const admit: Limiter = async (action, identity) => {
    if (!config.core) throw Error("Accounts unavailable");
    limiter ??= postgresLimiter((sql, args) => pool().query(sql, args), config.core.secret, refill);
    return limiter(action, identity);
  };

  return {
    auth: gateway(config, auth, admit, mailAvailable, accountDeletion(config, auth, database, admit, send, mailAvailable)),
    favorites: favorites(config, auth, database),
    async close() {
      if (closed) return;
      closed = true;
      await client?.end();
      if (draining.size) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            console.error("Database connection close timed out");
            resolve();
          }, 1500);
        });
        try {
          await Promise.race([Promise.all(draining), deadline]);
        } finally {
          clearTimeout(timer);
        }
      }
    },
  };
}

type Scope = ReturnType<typeof accountScope>;
export async function handleAccount(
  scope: Scope,
  endpoint: "auth" | "favorites",
  request: Request,
  requestScoped: boolean,
) {
  try {
    return await scope[endpoint](request);
  } finally {
    // Both gateways materialize the response. Only mail can run after return.
    if (requestScoped) await scope.close();
  }
}
