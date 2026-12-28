import { createHmac, randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Config } from "../auth/config.ts";
import type { createService } from "../auth/service.ts";
import { readBody, verifiedSession } from "../auth/gateway.ts";
import { favorite as table, favoriteBudget as budget } from "../db/schema.ts";

const label = z
  .string()
  .trim()
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]*$/u);
const name = label
  .min(1)
  .max(100)
  .regex(/[\p{L}\p{N}\p{P}\p{S}]/u);
const id = z.uuid();
const stamp = z.string().length(43);
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("save"),
    stamp,
    name,
    address: label.max(600),
    approximate: z.boolean(),
    point: z.tuple([z.number().min(-180).max(180), z.number().min(-85.051129).max(85.051129)]),
  }),
  z.strictObject({ action: z.literal("rename"), stamp, id, name }),
  z.strictObject({ action: z.literal("remove"), stamp, id }),
]);
function reply(status: number, data: object = {}) {
  const response = Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
  if (status === 429) response.headers.set("Retry-After", "2");
  return response;
}
type Database = Parameters<typeof createService>[0];
export function favorites(
  config: Config,
  service: () => Pick<ReturnType<typeof createService>, "handler">,
  database: () => Database,
) {
  return async (req: Request) => {
    if (!config.core) return reply(503, { error: "unconfigured" });
    const { origin, secret } = config.core;
    if (
      req.method !== "POST" ||
      req.url !== origin + "/api/favorites" ||
      req.headers.get("origin") !== origin
    )
      return reply(403);
    try {
      const parsed = command.safeParse(await readBody(req));
      if (!parsed.success) return reply(400);
      const input = parsed.data;
      const current = await verifiedSession(
        service(),
        origin,
        new Headers({ cookie: req.headers.get("cookie") ?? "" }),
      );
      if (current instanceof Response) return current;
      const userId = current.user.id;
      if (!current.session.id) return reply(401);
      // Bind mutations to the session that opened this drawer, even across a cookie change.
      const stamp = createHmac("sha256", secret)
        .update("favorites:v1\0" + current.session.id)
        .digest("base64url");
      if (input.action !== "list" && input.stamp !== stamp) return reply(401);
      const mine = eq(table.userId, userId);
      return await database().transaction(async (tx) => {
        // The upsert locks a single owner's row through slot allocation. Burst 15, refill one per 2 s.
        const [permit] = await tx
          .insert(budget)
          .values({ userId, fullAt: sql`clock_timestamp()+interval '2 seconds'` })
          .onConflictDoUpdate({
            target: budget.userId,
            set: { fullAt: sql`greatest(${budget.fullAt},clock_timestamp())+interval '2 seconds'` },
            setWhere: sql`${budget.fullAt} <= clock_timestamp()+interval '28 seconds'`,
          })
          .returning();
        if (!permit) return reply(429);
        if (input.action === "save") {
          const lng = Math.round(input.point[0] * 1e6),
            lat = Math.round(input.point[1] * 1e6);
          const rows = await tx
            .select({ slot: table.slot, lng: table.lng, lat: table.lat })
            .from(table)
            .where(mine);
          if (rows.some((p) => p.lng === lng && p.lat === lat)) return reply(409, { error: "duplicate" });
          const used = new Set(rows.map((p) => p.slot));
          let slot = 1;
          while (used.has(slot)) slot++;
          if (slot > 50) return reply(409, { error: "full" });
          await tx
            .insert(table)
            .values({
              userId,
              slot,
              lng,
              lat,
              id: randomUUID(),
              name: input.name,
              address: input.address,
              approximate: input.approximate,
            });
        } else if (input.action !== "list") {
          const ownRow = and(mine, eq(table.id, input.id));
          const [changed] =
            input.action === "rename"
              ? await tx.update(table).set({ name: input.name }).where(ownRow).returning()
              : await tx.delete(table).where(ownRow).returning();
          if (!changed) return reply(404);
        }
        const rows = await tx
          .select({
            id: table.id,
            name: table.name,
            address: table.address,
            approximate: table.approximate,
            lng: table.lng,
            lat: table.lat,
          })
          .from(table)
          .where(mine)
          .orderBy(desc(table.createdAt))
          .limit(50);
        return reply(200, {
          stamp,
          expiresAt: current.session.expiresAt,
          places: rows.map(({ lng, lat, ...place }) => ({ ...place, point: [lng / 1e6, lat / 1e6] })),
        });
      });
    } catch {
      return reply(503);
    }
  };
}
