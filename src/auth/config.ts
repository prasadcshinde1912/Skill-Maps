import { z } from "zod";
import { googleTestEmails } from "./google-beta.ts";

type Env = Record<string, string | undefined>;

function validUrl(value: string | undefined) {
  try { return new URL(value ?? ""); } catch { return null; }
}

function secure(url: URL, production: boolean) {
  return url.protocol === "https:" || (!production && url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
}

export function configuration(env: Env) {
  const production = env.NODE_ENV === "production";
  const url = validUrl(env.BETTER_AUTH_URL);
  const origin = url && secure(url, production) && url.origin === env.BETTER_AUTH_URL ? url.origin : null;
  const db = validUrl(env.DATABASE_URL);
  const database = db && ["postgres:", "postgresql:"].includes(db.protocol) && db.hostname &&
    db.username && db.password && db.pathname.length > 1 && !db.hash &&
    [...db.searchParams.keys()].every(k => ["sslmode","channel_binding"].includes(k)) &&
    ["require","verify-full",null].includes(db.searchParams.get("sslmode")) ? env.DATABASE_URL : undefined;
  const secret = env.BETTER_AUTH_SECRET;
  const core = origin && database && secret && secret.trim()===secret && secret.length>=32 &&
    new Set(secret).size >= 12 ? {origin, database, secret} : null;
  const clientId=env.GOOGLE_CLIENT_ID, clientSecret=env.GOOGLE_CLIENT_SECRET;
  const restrictGoogle = env.SKILLMAP_BETA_ALLOW_ACCOUNTS === "1" || !!env.SKILLMAP_GOOGLE_TEST_EMAILS;
  const allowedEmails = restrictGoogle ? googleTestEmails(env.SKILLMAP_GOOGLE_TEST_EMAILS) : null;
  const google = clientId && /^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId) &&
    clientSecret && /^[\w-]{16,}$/.test(clientSecret) && (!restrictGoogle || allowedEmails)
      ? {clientId,clientSecret,allowedEmails} : null;
  const key=env.RESEND_API_KEY, from=env.EMAIL_FROM;
  const mail = key && /^re_[\w-]{16,}$/.test(key) && from && z.email().safeParse(from).success ?
    {key,from} : null;
  return {core,google,mail};
}

export type Config = ReturnType<typeof configuration>;
export function readiness(config: Config) {
  const session = !!config.core;
  const email = session && !!config.mail;
  return {session, login:session, signup:email, verification:email, recovery:email,
    google:session && !!config.google};
}
