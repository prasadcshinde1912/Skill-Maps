# Optional account setup

The original authentication schema has been exercised on development Neon. **The existing hosted development instance already has the limiter migration and grants. Controlled hosted tests await approval.** Until installed, protected actions on this revision fail closed. Leave private values unset for guest use. Never give an agent credentials. Use an isolated development project and test recipients. Restart the server after settings change.

## Compatibility and deployment boundaries

- Node 22.23.5, Next 16.5.3 App Router, React 19.3.1, strict TypeScript 5.9.3. [Better Auth 1.7.32](https://better-auth.com/docs/integrations/next) runs behind a restricted Web Request handler. [Drizzle adapter](https://better-auth.com/docs/adapters/drizzle) uses PostgreSQL with `transaction:true`, drizzle-orm 0.45.4 and drizzle-kit 0.31.11. Core columns follow [Better Auth's schema](https://better-auth.com/docs/concepts/database) and are checked against the installed library. User name is the only editable profile field.
- [Neon connection guidance](https://neon.com/docs/connect/choose-connection): `pg` 8.23.1 uses pooled TLS on Node. Drizzle pins interactive transactions. One lazy pool per process, four clients, **15-second connection timeout** (a successful hosted connection took about 5,942 ms, exceeding the former five seconds), ten-second client query timeout. Verify server-side statement timeout separately. PGlite 0.6.4 cannot verify TCP, TLS, pooling, concurrent clients or hosted privileges.
- [OpenNext](https://opennext.js.org/cloudflare) documents Next 16 support. [Workers with Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/node-postgres/) support pg with Node compatibility. The current Worker uses direct PostgreSQL TLS. Hyperdrive is not configured. Verify [PostGIS availability](https://neon.com/docs/extensions/postgis) only when spatial work begins. No extension needed now.

## Worker account lifecycle

The [runtime](../src/auth/runtime.ts) creates a fresh [account scope](../src/auth/scope.ts) for every Worker auth and Favorites request. One lazy pool with one client serves PostgreSQL admission, Better Auth and Drizzle transactions for that request. At most four active pools per isolate are admitted. The counter is local resource protection. Shared PostgreSQL quotas remain authoritative across isolates. Invalid requests and status checks need no pool. The handler awaits cleanup in `finally`, including a bounded wait for connection end events after pool shutdown. Node retains its shared four-client pool. The post-response mail callback needs no database connection.

The [staging test](../tests/worker-auth.mjs) checks TLS with a temporary local trust root. It verifies that workerd accepts a Node-issued session, rejects a wrong password, issues secure cookies, handles concurrent session reads, reads Favorites, revokes the session, closes connections and fails closed on missing admission privileges. The password exchange inside this PostgreSQL fixture is distinct from Better Auth's unchanged scrypt user password hashing. It does not establish compatibility with Neon's authentication handshake.

**Compatibility gate.** PostgreSQL 17 with SCRAM-SHA-256-PLUS passed on Node but returned 503 for the same session in workerd. The bundled `pg-cloudflare` 1.4.1 socket lacks `getPeerCertificate()`, required by `pg` for that exchange. Preserve certificate verification and channel binding. Verify the exact isolated pooled endpoint's authentication method after approval. If it requires this exchange, validate a compatible transport or retain the Node account runtime before rollout. Check Worker CPU for sign-in, signup and reset, cold starts, concurrent memory use, post-response mail, OAuth callbacks and proxy controls separately. Local timings are diagnostic only.

## Private settings and later migration

1. Create a separate [Neon](https://neon.com/) database or TLS-enabled PostgreSQL instance. Use a dedicated schema owner for migrations and a distinct non-owner login with no elevated roles for requests. Put the **pooled** runtime connection in `DATABASE_URL`. Use a PostgreSQL URI with encoded user/password and database path. Only `sslmode=require`/`verify-full` and `channel_binding` flags are accepted; the runtime enforces certificate validation and enables channel binding. No plaintext local database mode.
2. Manually move any `DATABASE_URL_UNPOOLED` out of `.env.local` and all Next-loaded files into an operator-only secret store, unset it in app/build shells and restart. Next loads those files even if the runtime never references that variable. Keep the direct owner URI exclusive to migration. `db:migrate` no longer loads `.env.local`. No migration runs during install, build, startup or authentication. See the approval procedure below; existing auth table grants remain unchanged.
3. Set `BETTER_AUTH_URL` to the exact origin without a trailing slash, typically `http://localhost:3000` under `npm run dev`. Open that same host. Production mode requires HTTPS. Generate a unique `BETTER_AUTH_SECRET` locally with 32 random bytes or more. From a private terminal in the checkout, if `.env.local` has **no existing secret entry**, this appends one without displaying it:

   ```sh
   node -e 'require("node:fs").appendFileSync(".env.local","\nBETTER_AUTH_SECRET="+require("node:crypto").randomBytes(48).toString("base64url")+"\n",{mode:0o600})'
   ```

4. **Email**: create a sending key (`RESEND_API_KEY`) at [Resend](https://resend.com/), verify the sender domain and DNS records, and set `EMAIL_FROM` to a plain sender mailbox. Test senders typically only reach the account owner's address. A custom domain may cost money. Check [current quotas](https://resend.com/pricing) before enabling arbitrary recipients. No paid plan required by code. Disable email link rewriting/tracking; verify fragment preservation. Resend is called via its [HTTP API](https://resend.com/docs/api-reference/emails/send-email) with a six-second timeout. A request accepted by SkillMap is not a provider receipt or proof of delivery. The server schedules delivery after responding; failed sends are reported by category only and pause new mail requests locally for one minute. No durable queue. Retry via resend or recovery. Wrong sender DNS, provider outages or quota failures can leave accounts pending verification.
5. **Google**: in Google Cloud Console configure consent, test users and a Web application OAuth client. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` together. Register exactly `http://localhost:3000/api/auth/callback/google` in development and `<BETTER_AUTH_URL>/api/auth/callback/google` for the HTTPS instance. Only verified Google identities are eligible. On Render beta, set server-only `SKILLMAP_GOOGLE_TEST_EMAILS` to a nonempty comma-separated list of at most 20 exact approved addresses. The preflight and account configuration fail closed without it; the verified Google profile is checked before account creation or login. Google testing status alone is not an application allowlist. Keep mail registration off until separately validated. Better Auth handles state and PKCE. No implicit or manual linking endpoints. Same-email collisions must use the original method. OAuth navigation preserves only zoom and bearing in temporary tab storage; center and selection reset for privacy.

## Security and checks

`GET /api/auth/status` returns configuration flags only. `GET /api/auth/account` returns only the verified session owner's name, email and expiry. No polling. Existing verified password users can sign in without email delivery. Signup, resend and recovery require mail settings. Google sign-in requires core settings and Google credentials, independent of email delivery.

Server-controlled verification and reset emails use URL fragments cleared by the dialog launcher, then explicit same-origin POST. Verification expires in one hour; repeated verification does not sign in. Password reset expires in 15 minutes and consumes the reset record transactionally with password replacement and session revocation. The change notification is best effort. Sessions use HttpOnly SameSite=Lax cookies, Secure on HTTPS, fixed seven-day expiry, no client token storage. No password-change or deletion endpoint.

`npm test` uses in-memory PGlite and, when `pg_config` locates `initdb`, a fresh local PostgreSQL cluster with TCP disabled and a private Unix socket. It checks the data directory, role and socket before applying test SQL. No configured database URL or external mail. PGlite serializes calls. `npm run smoke` uses guest mode and mocked failure paths.

## Shared admission policy

`Limiter` in `src/auth/limits.ts` returns zero or a retry delay in seconds. Every admitted attempt costs one permit per listed scope, including successes and downstream failures. No success resets any budget. **B / T** means burst B from idle, then one permit every T seconds, continuously. Defaults below; `AUTH_REFILL_FACTOR` accepts only 1 (default), 2, 3 or 4 and multiplies every T and retry value. Keep it identical on all instances. Invalid settings fail closed on protected actions. Drain existing debt before changing rates (allow up to 40 minutes idle). Retry is the rounded-up longest interval for the endpoint, independent of eligibility, scope hit and remaining capacity.

| Action | Service B / T | Subject B / T | Retry seconds |
|---|---:|---:|---:|
| sign-in/email | 16 / 1.5 | email 8 / 10 | 10 |
| sign-up/email | 4 / 10 | email 2 / 300 | 300 |
| send-verification-email | 4 / 15 | email 2 / 300 | 300 |
| request-password-reset | 5 / 12 | email 2 / 300 | 300 |
| reset-password | 6 / 5 | — | 5 |
| verify-email | 12 / 2 | — | 2 |
| sign-in/social | 10 / 3 | — | 3 |
| callback/google | 20 / 1.5 | — | 2 |
| update-user | 20 / 1 | verified owner 4 / 15 | 15 |
| revoke-other-sessions | 40 / 0.5 | verified owner 6 / 5 | 5 |

These are small-instance starting limits. Login allows typing mistakes with a short refill; independent mail budgets constrain sends without spending recovery on signup. Together these permit six initial mail requests per address across three actions, then three per five minutes; delivery depends on eligibility. Aliases can still share an inbox. Reset and verification use service-only bounds: high-entropy tokens never become stored keys. Reset costs more CPU. Callback capacity exceeds initiation to accommodate redirects; validation and state consumption remain with Better Auth **after** admission. Profile writes require a live session; termination has more headroom. Logout, ordinary session reads, status and maps bypass admission.

The gateway accepts no forwarded identity, including localhost, X-Forwarded-For and CF-Connecting-IP. There is no verified proxy boundary yet. It validates origin, JSON size (8 KiB) and shape before POST admission, looks up ownership first for private writes and never infers eligibility from a limiter lookup. Email inputs are lowercased like registration; generic login failures and accepted mail responses cover unknown accounts. Provider calls run after the response. Network, database and provider failure timing can still vary. Denials return private no-store 429 with `Retry-After`; attempts during cooldown do not extend it. A determined attacker can race for each refill or exhaust one endpoint across users. Other sign-in methods, recovery and sessions have independent budgets. Add edge controls with verified address provenance, slow-body and hashing concurrency limits before public access. This does not stop volumetric DDoS.

Admitted mail actions use the same 350 ms handler timing floor for successful and account-ineligible outcomes, without holding a database connection during the delay. Both return a generic 202 without cookies. Rate limits and infrastructure errors remain distinct. This is not constant-time protection. Slow lookups, contention and the existing observable provider pause during failures can still leak activity. Keep Resend test sending restricted to the account owner's inbox and use a verified production domain; a provider ID means acceptance, not confirmed delivery.

Google callback admission precedes state validation. Requests with fabricated nonempty state can exhaust the shared callback budget and temporarily block legitimate redirects. A preliminary rejection leaves OAuth state untouched, but the flow can expire before retry. Before public deployment, add per-client throttling at a trusted ingress that strips spoofed forwarding headers and prevents direct origin bypass. The application currently trusts no client-address headers.

### Database semantics and maintenance

One parameterized call to the security-invoker function in `0001_auth_budget.sql` runs in one implicit transaction at PostgreSQL READ COMMITTED. GCRA stores the time at which a bucket is full. With database time t, admit when `full_at <= t + (B-1)*T`, advancing to `max(full_at,t)+T`. No wall-clock window boundary or accumulating counter. Each transaction creates or locks its permanent endpoint row first, samples `clock_timestamp()` after locking, checks service capacity, then conditionally upserts at most one higher subject slot. A subject denial leaves service debt untouched. Errors roll back both; no authentication work runs inside this transaction. No retries after timeouts or uncertain commits. A lost reply can cost one admission. No cross-endpoint global lock. Lock timeout 750 ms; the app sheds limiter work when four clients are already queued. Failures return generic 503 except verified self-revocation can still reach Better Auth. Full database outages can also prevent session access or logout.

HKDF-SHA256 derives a dedicated key from the stable server-side Better Auth secret (salt `SkillMap`, info `auth-budget:v1`). HMAC-SHA256 over action, NUL and canonical email or verified user ID selects a 16-bit slot in one of six disjoint ranges. Only integer slot and finite timestamp persist. No raw identifiers, IPs, tokens, hashes of passwords or slot logging. Collisions share capacity (1 in 65,536 per pair per range). Coordinate secret rotation across replicas: subject assignments change, old debt can affect reassigned slots until refill, endpoint budgets persist. Plan separately for signed cookies, links and encrypted OAuth data. Never generate a new key on startup.

Primary key and range constraint cap live rows at **393,226** including ten service rows. Even with random identifiers only admitted subjects allocate rows. Fully replenished slots are reusable immediately. `budget_expiry` indexes `full_at`. After approval, schedule `scripts/prune-auth.sql` as maintenance owner outside the app, initially once per minute (one batch of up to 256 expired subject rows, `FOR UPDATE SKIP LOCKED`, no request timers). Monitor oldest expired age, batch saturation, vacuum, index bloat and WAL; adjust cadence for retention and cost. No guaranteed physical erasure deadline without scheduling; logical row bounds do not cap MVCC or backup bytes.

Cost estimate: one extra pool checkout/query and network round trip per protected request, one or two rows locked for SQL execution only. Hot endpoints serialize and can pressure the four-client pool. Cold Neon wake-up may dominate authentication latency. Writes, rejected probes and frequent cleanup use compute and can prevent scale-to-zero. Measure warm/cold p50/p95, lock waits, transaction duration, queue depth and storage on the approved test branch. No hosted performance estimate from WebAssembly. Future OpenNext requires verification of Node crypto, `pg`/TLS, request lifetime, pool scope, post-response mail and hashing limits; no Workers compatibility claim.

## Hosted checkpoint — approval required

Steps 1 and 2 describe provisioning a fresh branch only. Do not rerun migration or grants on the existing hosted instance. See the [current checkpoint](../DEVELOPMENT_STATUS.md).

1. Confirm a backed-up, isolated **development** branch, distinct runtime/owner roles, public schema and owner migration journal containing only `0000_auth` (created_at `1798205457905`). Verify `public.auth_budget` is absent. Review both migration files; Drizzle applies **all** pending migrations. Stop on any mismatch. In Bash with tracing off, after approval:

   ```bash
   npm run db:check &&
   ( read -rsp 'Direct development owner URI: ' DATABASE_URL_UNPOOLED &&
     export DATABASE_URL_UNPOOLED &&
     npm run db:migrate )
   ```

2. In the same development branch's SQL console as owner, confirm the actual runtime name (substitute if different). Check default privileges first; do not proceed if inherited rights are broader. After permission approval:

   ```sql
   GRANT SELECT, INSERT, UPDATE ON TABLE public.auth_budget TO skillmap_runtime;
   GRANT EXECUTE ON FUNCTION public.admit_auth(integer,integer,integer,integer,integer,integer) TO skillmap_runtime;
   ```

   Existing public schema USAGE is required. No runtime cleanup, schema creation, DDL, TRUNCATE, ownership, elevated membership or migration journal grants. As the restricted runtime, verify the first four flags true and the rest false:

   ```sql
   SELECT current_user, current_database(),
     has_table_privilege('public.auth_budget','SELECT') AS can_read,
     has_table_privilege('public.auth_budget','INSERT') AS can_insert,
     has_table_privilege('public.auth_budget','UPDATE') AS can_update,
     has_function_privilege('public.admit_auth(integer,integer,integer,integer,integer,integer)','EXECUTE') AS can_call,
     has_table_privilege('public.auth_budget','DELETE,TRUNCATE,REFERENCES,TRIGGER') AS excessive_table,
     has_schema_privilege('public','CREATE') AS schema_create,
     has_database_privilege(current_database(),'CREATE') AS db_create,
     rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
   FROM pg_roles WHERE rolname=current_user;
   SHOW statement_timeout;
   ```

3. With separate live-test approval, use two local processes with the same key, settings and pooled runtime role, each using its own exact trusted origin. Confirm no owner variable. At default factor, alternate nine concurrent wrong-password requests for one synthetic unused address in under ten seconds: expect eight 401 and one private 429 with retry 10. Restart one process before refill and verify continued rejection; after ten seconds test one admission. Check an independent address and recovery isolation, counts only, no request logging. Test concurrent cleanup on expired fixtures only with separate approval. Verify a disconnected test process fails closed while maps still load.
4. With controlled test users and authorised recipients only, verify Google redirects, verification, login, persistence, ownership, logout, two-session reset revocation, old-password and replay rejection, new login and mail limits. Confirm actual inbox delivery separately from Resend acceptance. Record redacted counts, timing and failures. Require concurrent reset testing, proxy/CSP review, durable notification strategy and runtime verification before production. See [security](../SECURITY.md).
