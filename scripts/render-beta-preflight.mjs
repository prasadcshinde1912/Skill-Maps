import { pathToFileURL } from "node:url";
import { googleTestEmails } from "../src/auth/google-beta.ts";

const fail = (reason) => { throw Error(reason); };
function database(value) {
  try {
    const url = new URL(value);
    return ["postgres:", "postgresql:"].includes(url.protocol) && !!url.hostname &&
      !!url.username && !!url.password && url.pathname.length > 1 &&
      !url.hash && [...url.searchParams.keys()].every(k=>["sslmode","channel_binding"].includes(k)) &&
      ["require","verify-full",null].includes(url.searchParams.get("sslmode"));
  } catch { return false; }
}

export function validateBeta(env) {
  const port = Number(env.PORT);
  if (!/^\d+$/.test(env.PORT ?? "") || !Number.isInteger(port) || port < 1 || port > 65535)
    fail("Render port required");
  if (env.SKILLMAP_STANDALONE !== "1" || env.SKILLMAP_BUDGET_BACKEND !== "postgres" ||
    env.SKILLMAP_WORKERS_BUILD === "1" || env.SKILLMAP_BUDGET_DIR)
    fail("Render beta requires explicit persistent PostgreSQL quota mode");
  if (env.SKILLSWAPS_ORIGIN || env.SKILLMAP_DIRECTORY_TOKEN)
    fail("Expert discovery is not enabled for this beta");
  if (!["0","1"].includes(env.SKILLMAP_BETA_ALLOW_ACCOUNTS) ||
      !["0","1"].includes(env.SKILLMAP_BETA_ALLOW_PROVIDER))
    fail("Explicit beta feature gates required");
  const account = env.SKILLMAP_BETA_ALLOW_ACCOUNTS === "1";
  const provider = env.SKILLMAP_BETA_ALLOW_PROVIDER === "1";
  if (env.DATABASE_URL_UNPOOLED) fail("Migration credentials must never be supplied to the running service");
  if (account) {
    if (!database(env.DATABASE_URL) || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32)
      fail("Approved isolated account runtime configuration required");
    let origin;
    try { origin = new URL(env.BETTER_AUTH_URL); } catch { fail("Exact HTTPS beta origin required"); }
    if (origin.protocol !== "https:" || origin.origin !== env.BETTER_AUTH_URL ||
        origin.origin !== env.RENDER_EXTERNAL_URL || !origin.hostname.endsWith(".onrender.com"))
      fail("Exact Render HTTPS beta origin required");
    if ((!!env.RESEND_API_KEY !== !!env.EMAIL_FROM) ||
        (!!env.GOOGLE_CLIENT_ID !== !!env.GOOGLE_CLIENT_SECRET))
      fail("Configure approved mail or OAuth credentials together");
    if (env.GOOGLE_CLIENT_ID && !googleTestEmails(env.SKILLMAP_GOOGLE_TEST_EMAILS))
      fail("Google beta requires a valid explicit test-email allowlist");
    if (!env.GOOGLE_CLIENT_ID && env.SKILLMAP_GOOGLE_TEST_EMAILS)
      fail("Google test allowlist requires OAuth credentials");
  } else if (["DATABASE_URL","BETTER_AUTH_URL","BETTER_AUTH_SECRET","RESEND_API_KEY","EMAIL_FROM",
              "GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","SKILLMAP_GOOGLE_TEST_EMAILS"].some(k=>!!env[k]))
    fail("Guest beta must not inherit account credentials");
  if (provider) {
    if (!env.GEOAPIFY_API_KEY?.trim() || !database(env.SKILLMAP_BUDGET_DATABASE_URL))
      fail("Dedicated provider key and persistent quota database are required");
  } else if (env.GEOAPIFY_API_KEY || env.SKILLMAP_BUDGET_DATABASE_URL)
    fail("Guest beta must not inherit provider credentials");
  return { port, account, provider };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const beta = validateBeta(process.env);
    console.log("Render beta preflight passed; accounts:",beta.account?"enabled":"off",
      "provider:",beta.provider?"enabled":"off");
  } catch (error) {
    console.error("Render beta preflight refused:",error.message);
    process.exitCode=1;
  }
}
