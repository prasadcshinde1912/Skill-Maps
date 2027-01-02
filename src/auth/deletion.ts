import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema.ts";
import type { Config } from "./config.ts";
import type { Limiter } from "./limits.ts";
import type { Send } from "./mail.ts";
import type { createService } from "./service.ts";
import { readBody, verifiedSession } from "./gateway.ts";

type Database = Parameters<typeof createService>[0];
export const deletionActions = ["request-account-deletion", "cancel-account-deletion", "confirm-account-deletion"] as const;
type Action = typeof deletionActions[number];
const empty = z.strictObject({});
const confirm = z.strictObject({
  confirmation: z.literal("DELETE"),
  code: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
});
const reply = (status: number, body: object = {}) => Response.json(body, {
  status, headers: {"Cache-Control":"private, no-store", "Referrer-Policy":"no-referrer"},
});
const lifetime = 10 * 60 * 1000;

// A verified email plus the very same live authenticated session are required.
// Email proof works for both password and Google-only accounts, without exposing
// the underlying library deletion endpoints or relying on a merely fresh session.
export function accountDeletion(config: Config, service: () => Pick<ReturnType<typeof createService>, "handler">,
  database: () => Database, admit: Limiter, send: Send, mailAvailable: () => boolean) {
  return async (request: Request, action: Action): Promise<Response> => {
    if (!config.core) return reply(503);
    const { origin, secret } = config.core;
    if (request.method !== "POST" || request.url !== origin + "/api/auth/" + action ||
      request.headers.get("origin") !== origin) return reply(403);
    const parsed = (action === "confirm-account-deletion" ? confirm : empty).safeParse(await readBody(request));
    if (!parsed.success) return reply(400);
    const mac = (purpose: string, ...parts: string[]) => createHmac("sha256", secret)
      .update(JSON.stringify(["account-deletion:v1", purpose, ...parts])).digest("base64url");
    try {
      const current = await verifiedSession(service(), origin, new Headers({cookie: request.headers.get("cookie") ?? ""}));
      if (current instanceof Response) return current;
      const {id, email} = current.user;
      const sessionId = current.session.id;
      if (!sessionId) return reply(401);
      if (action === "request-account-deletion" && (!config.mail || !mailAvailable())) return reply(503);
      // Reuse established database-backed mail, password-attempt and owner budgets.
      const [bucket, subject] = action === "request-account-deletion" ? ["send-verification-email", email] as const
        : action === "confirm-account-deletion" ? ["sign-in/email", email] as const : ["update-user", id] as const;
      const retry = await admit(bucket, subject);
      if (retry) {
        const response = reply(429);
        response.headers.set("Retry-After", String(retry));
        return response;
      }
      const identifier = "skillmap-delete:" + mac("owner", id);
      const result = await database().transaction(async tx => {
        // Serialize request, cancel and confirmation per account. Recheck the
        // session inside the transaction so revoked sessions cannot delete.
        const [owner] = await tx.select({id:schema.user.id}).from(schema.user)
          .where(and(eq(schema.user.id,id),eq(schema.user.email,email),eq(schema.user.emailVerified,true))).for("update");
        if (!owner) return {status:401};
        const [active] = await tx.select({id:schema.session.id}).from(schema.session)
          .where(and(eq(schema.session.userId,id),eq(schema.session.id,sessionId),
            sql`${schema.session.expiresAt} > clock_timestamp()`)).for("update");
        if (!active) return {status:401};
        const mine = eq(schema.verification.identifier, identifier);
        if (action === "cancel-account-deletion") {
          await tx.delete(schema.verification).where(mine);
          return {status:200};
        }
        if (action === "request-account-deletion") {
          const code = randomBytes(16).toString("base64url");
          const row = {value: mac("proof", id, sessionId, code),expiresAt:new Date(Date.now()+lifetime)};
          await tx.insert(schema.verification).values({id:randomUUID(),identifier,...row})
            .onConflictDoUpdate({target:schema.verification.identifier,set:row});
          return {status:202, code};
        }
        if (!("code" in parsed.data)) return {status:400};
        const [challenge] = await tx.select({value:schema.verification.value}).from(schema.verification)
          .where(and(mine,sql`${schema.verification.expiresAt} > clock_timestamp()`)).for("update");
        const candidate = mac("proof", id, sessionId, parsed.data.code);
        if (!challenge || challenge.value.length !== candidate.length ||
          !timingSafeEqual(Buffer.from(challenge.value),Buffer.from(candidate))) return {status:400};
        // Foreign keys cascade to session, account, favorite and favorite_budget.
        // Remove the pending deletion proof and owner-bound password-reset records.
        await tx.delete(schema.verification).where(or(mine,eq(schema.verification.value,id)));
        const deleted = await tx.delete(schema.user).where(eq(schema.user.id,id)).returning();
        if (deleted.length !== 1) throw Error("Account deletion did not complete");
        return {status:200};
      });
      if (result.code) {
        try { await send({kind:"delete-account",email,token:result.code}); }
        catch {
          // Fail closed on delivery failure. Do not cancel a newer request.
          await database().delete(schema.verification).where(and(
            eq(schema.verification.identifier,identifier),
            eq(schema.verification.value,mac("proof",id,sessionId,result.code)),
          ));
          return reply(503);
        }
      }
      const response = reply(result.status, result.status < 300 ? {ok:true} : {});
      if (action === "confirm-account-deletion" && result.status === 200) {
        const secure = origin.startsWith("https:");
        response.headers.append("Set-Cookie", (secure ? "__Secure-" : "") +
          "skillmap.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : ""));
      }
      return response;
    } catch { return reply(503); }
  };
}
