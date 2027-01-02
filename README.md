# SkillMap

**Development preview — not a production deployment.** Map exploration, optional place search, directions and account foundations are implemented locally. Hosted verification remains open.

[Developer portfolio](https://prasadshinde.pages.dev/) · [SkillMeet beta](https://skillmeet.prasadcshinde1912.workers.dev/)

Standalone 2D map viewer for the SkillSwaps ecosystem. Opens on Pune, India by default. Explore with touch, mouse, trackpad or the focused map's arrow and +/- keys. Select a point by tapping, clicking, selecting the center readout or entering **latitude, longitude**. The logo returns to the starting region. **Locate me** offers a one-time fix or foreground live location. Use **Pause follow** to explore and **Recenter** to resume. Leaving the visible tab stops live location.

**2D guidance beta** — choose a place or Favorite, open Directions, choose Drive, Walk or Cycle and select **Start navigation**. Confirm to use the current device location instead of the preview origin. SkillMap sends the current coordinates and destination to Geoapify for routing and limited reroutes. The estimate excludes live traffic. Follow real signs and conditions. Use **End navigation** to stop and return to the starting region. Physical-device testing is pending.

With [Geoapify configured](docs/architecture.md#named-places-and-directions), type a name or address, select a suggestion with the arrow keys and Enter, or submit to search. Use Directions to select two endpoints by search, coordinates or map clicks. Search text and routing endpoints go to Geoapify.

Signed-in users can select a place or drop a pin, press the star and confirm a name. Open **Saved** to rename, remove, view or route to a Favorite. The [Saved Places migration](docs/architecture.md#hosted-approval-gate) is applied and rollback-tested on the development database; production rollout remains unverified.

Open **Sign in** (person icon on smaller screens) for optional independent Better Auth accounts. [Account setup](docs/accounts.md) explains credentials, migrations and live checks. The public map works without them.

## Independent installation

Use Git, Node.js 22.19+ (tested with 22.23.5) and npm 10. No account, key, database or environment file is needed. Use a checkout containing this implementation.

```sh
git clone https://github.com/prasadcshinde1912/Skill-Maps.git
cd Skill-Maps
npm ci
npm run dev
```

Visit http://localhost:3000. Optional settings go in ignored `.env.local`; see [.env.example](.env.example) and [configuration](docs/architecture.md). Restart after changing them.

```sh
npm test
npm run db:check
npm run typecheck
npm run lint
npm run build
npm run scan -- --bundle
npm start
```

Stop dev before starting production on the same port. Serve `public/` alongside the Next build, including the generated MapLibre worker. Use HTTPS and preserve the configured headers. The default Node build uses local SQLite. No Cloudflare account is needed.

### Free Render beta preparation

The opt-in [Render beta Blueprint](render.beta.yaml) selects one Free Node web service and no paid resources. It does not provision any database or deploy anything by itself. Start with guest-only map access; live accounts and routing are separate approval-gated configurations described in the [Render beta runbook](docs/render-beta.md).

### Local Worker verification

Use a clean working copy without environment files, provider credentials or private assets, with dependencies installed. On Linux run these checks serially.

```sh
export NODE_OPTIONS=--max-old-space-size=2048
npm run cf:build
npm run cf:check
```

The first command builds OpenNext. The second uses Wrangler’s local dry run and runs the assembled Worker in Miniflare with synthetic responses. It does not publish or provision anything. The Worker uses [two separate request budgets](docs/architecture.md#request-budgets). Run `npm run build` again before serving a normal Node production build because both builds use `.next`. Hosted CPU limits and account integrations still need verification.

### Standalone staging dry run

In the same credential-free build directory, run `npm run cf:check:staging` after `npm run cf:build`. The [separate configuration](wrangler.staging.jsonc) has no route, preview URL or workers.dev exposure. Its SQLite Durable Object declaration takes effect only on a future deployment. The standalone flag forces expert discovery off. Keep `SKILLSWAPS_ORIGIN` and `SKILLMAP_DIRECTORY_TOKEN` absent. No staging credentials are needed for this check.

Run as an unprivileged Linux user with OpenSSL and a local PostgreSQL server toolchain. The tests use `pg_config --bindir` or an explicit `SKILLMAP_TEST_PG_BIN` directory with `initdb`, `pg_ctl` and `postgres`. The [integration test](tests/worker-auth.mjs) creates a temporary cluster, loopback TLS certificate and synthetic identities. It runs the three local migrations there, then stops and removes the cluster. It uses no supplied database URL. The ordinary fixture uses the PostgreSQL password exchange inside verified TLS. The separate command `node tests/worker-auth.mjs --scram` requests SCRAM with channel binding and currently fails in workerd. See [account limitations](docs/accounts.md#worker-account-lifecycle). These commands never deploy.

### Optional real-provider smoke test against a running server (Linux shell)

```sh
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.private/browsers"
npx --no-install playwright install chromium --only-shell
npm run smoke
```

Targets current WebGL 2 browsers on Linux, Windows, macOS, Android and iOS/iPadOS. See [tested coverage](DEVELOPMENT_STATUS.md). On a phone use a trusted HTTPS development origin on a controlled network; plain LAN HTTP generally cannot request location. Full screen depends on browser support. Network required. No PWA installation, offline maps or background tracking.

Local authentication tests use PostgreSQL compiled to WebAssembly, real Better Auth operations and an in-memory email sink. They don't access your configured database. Browser tests expect accounts and Geoapify to be unconfigured. They load live OpenFreeMap tiles and mock successful navigation. SkillSwaps remains inactive. [Provider setup and decisions](docs/architecture.md) lists their sources.

MIT application license. [Third-party terms](docs/attribution.md) apply separately. See [security](SECURITY.md) and [contributing](CONTRIBUTING.md).
