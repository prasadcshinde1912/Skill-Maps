import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

let pool;
try {
  const url = new URL(process.env.DATABASE_URL_UNPOOLED ?? "");
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.username || !url.password || !url.hostname || url.pathname.length < 2 ||
      process.env.DATABASE_URL === process.env.DATABASE_URL_UNPOOLED) throw Error();
  url.search = "";
  pool = new Pool({ connectionString:url.href, ssl:{rejectUnauthorized:true},
    max:1, connectionTimeoutMillis:15000, statement_timeout:30000 });
  await migrate(drizzle(pool), { migrationsFolder:"./drizzle" });
  console.log("Migration complete.");
} catch {
  console.error("Migration failed. Check the separate migration URL, TLS and role permissions.");
  process.exitCode=1;
} finally {
  await pool?.end();
}
