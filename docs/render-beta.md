# Free Render beta · local preparation

This is a **public guest-map beta plan, not production hosting** and does not deploy or provision anything. Render documents 750 Free instance-hours per workspace per month, sleeping after 15 idle minutes, approximately one minute to wake and ephemeral disk ([free deployment limits](https://render.com/docs/free)). No persistent disk is available on a Free service. Verify limits, regional availability and account eligibility before creating resources. Do not add an always-on ping, paid add-on, payment card or paid database to avoid these limits. No claim is made that 512 MB/0.1 CPU can handle sustained load.

## Stage 1: guest-only

1. Review and separately approve one Free Web Service from this repository. Explicitly choose [render.beta.yaml](../render.beta.yaml) as the Blueprint file instead of deploying on every main push. Review the previewed resource plan: one web service, **free**, Singapore if available, no disk/database/custom domain, automatic deploy off. Disable Blueprint auto-sync separately. No resources are created by this file locally.
2. Use the generated HTTPS `onrender.com` URL. Do not invent an origin. The manifest pins the locally tested Node version, uses a bounded build and start command, and includes a shallow `/api/health` endpoint that performs no provider or database request. The preflight explicitly rejects inherited account, directory or provider configuration until the corresponding feature gate is enabled.
3. Clear any automatically supplied sensitive environment values. Keep `SKILLMAP_BETA_ALLOW_ACCOUNTS=0` and `SKILLMAP_BETA_ALLOW_PROVIDER=0`. Keep `SKILLMAP_STANDALONE=1`, `SKILLMAP_BUDGET_BACKEND=postgres`; do not configure a local SQLite directory on ephemeral hosting.
4. Verify HTTPS, expected response headers, map tiles, coordinates/DIGIPIN, mobile and privacy controls; account and paid-key routes should fail closed. A successful liveness check does not prove database or API readiness. Inspect free memory and cold-start behavior without repeatedly waking the service.

## Stage 2: isolated database and quota

Only after separate approval and backup/recovery review, provision an **isolated Neon staging database/branch** and least-privilege runtime roles. Do not use the existing live account database or migration credentials on the public beta. Verify Neon free allowance and TLS, host name and SCRAM channel binding; never disable them. Apply approved migrations using the dedicated unpooled migration role offline, not at application startup or during Render builds. Quota storage must be independent of release directories and process restart. Grant the quota runtime role only schema USAGE and EXECUTE on the two budget functions; do not grant table access or migration privileges. A separate role/connection URL is required for the quota ledger.

Geoapify documents that all Free projects/keys in the same account share the 3,000-credit daily allowance ([getting started](https://www.geoapify.com/get-started-with-maps-api/)). A new key or project does not create a separate free allowance. Before enabling PostgreSQL quota scopes, identify all writers against that shared allowance, stop prior writers and wait a full rolling 24-hour window, or reconcile every outstanding reservation into the persistent ledger. Never start an empty quota ledger alongside a prior SQLite or Worker writer on the same allowance, even when keys differ. Do not split or rotate keys to evade provider limits. Dedicated scopes are provisioned by an operator, not recreated on restart. Missing, incompatible or unavailable budget storage denies upstream dispatch. Migration `0003_request_budget` adds the tables and two SQL functions but deliberately seeds no scopes. Only the migration operator may provision a fresh, reconciled ledger:

```sql
-- Guest beta: provision only navigation; do not allocate an independent
-- expert quota against the same account's free allowance.
INSERT INTO public.request_budget_scope(scope, version) VALUES ('navigation', 1);
-- Substitute an existing restricted, dedicated budget LOGIN role. Never grant
-- these permissions to PUBLIC and never put this role's password in SQL files.
GRANT USAGE ON SCHEMA public TO skillmap_beta_budget;
GRANT EXECUTE ON FUNCTION public.reserve_request_budget(text, boolean) TO skillmap_beta_budget;
GRANT EXECUTE ON FUNCTION public.settle_request_budget(text, uuid, double precision) TO skillmap_beta_budget;
```

The functions serialize each scope on its provisioned row, use the database clock, reserve 101 credits for route calls, settle once against measured distance and retain holds after uncertain failures. The separate budget runtime role must not inherit the migration owner or account runtime privileges. Preserve prior holds when switching hosts. Never add an artificial local fallback to make the demo work.

Set `SKILLMAP_BUDGET_DATABASE_URL` to the restricted TLS budget connection and `GEOAPIFY_API_KEY` to the dedicated key only after the migration, grants, scope readiness and key entitlement are verified. Then deliberately set `SKILLMAP_BETA_ALLOW_PROVIDER=1`; verify quota persistence across restart and provider errors. The beta still suppresses optional directory discovery. A sleeping quota compute gets up to six seconds for connection establishment and eight seconds for the bounded quota operation; statement and query timeouts remain short. There is no automatic retry, provider dispatch on an unknown reservation, artificial keepalive, or quota bypass. The navigation request has a 15-second overall deadline and each upstream call a 10-second cap. If a cold compute still exceeds the deadline, the visitor can retry manually. Review Neon and Geoapify limits and stop before any paid usage.

## Stage 3: isolated account test, still not public production

After approval and verified TLS, configure isolated `DATABASE_URL`, a strong separate `BETTER_AUTH_SECRET`, exact `BETTER_AUTH_URL` matching Render's verified `RENDER_EXTERNAL_URL` and set `SKILLMAP_BETA_ALLOW_ACCOUNTS=1`. Do not configure migration credentials. Leave email and Google unavailable until real sender/OAuth setup and consent are approved. The preflight rejects a different origin and partial provider credentials. For the explicitly configured account beta, the Node request adapter translates only Next’s bound listener URL (0.0.0.0 at PORT) to the pinned HTTPS Render origin, requiring the exact Host. It ignores forwarded headers and preserves the original Origin for the existing CSRF checks; no other origin is accepted. Confirm same-origin protocol/host, cookies, login, expiration/revocation, account isolation, deletion confirmation, memory and rate controls on synthetic accounts before accepting real registrations. Cold-start latency may exceed the existing client timeout. Do not weaken CSRF, TLS, session cookie or password hashing to improve availability. Review additional privacy/legal launch controls separately.

No hosted verification, free-host capacity, proxy behavior, exact memory consumption or provider eligibility has yet been established. No deployment, billing or hosted migration is authorized by this document.
