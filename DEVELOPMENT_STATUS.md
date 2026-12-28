# SkillMap checkpoint — 2026-12-28

## Nearby Places

Built on clean main at `febcf0d`. Open **Nearby** beside the map center readout when live tracking is off. Choose the map center captured on opening, an existing selected destination pin or one-time current location. Select a radius of 500 m, 1 km, 2 km or 5 km and one of colleges, libraries, cafés, restaurants, hospitals, pharmacies, parks, shops, transit or ATMs. Only the Search action starts a request. Choosing a result opens the existing marker. Directions sets the destination and Save opens Favorites for confirmation.

**Privacy and cost.** The [nearby gateway and location lifecycle](docs/architecture.md#nearby-places) use the existing server-only key, same-origin validation and shared credit ledger. Each explicit search requests at most 20 places and reserves one credit. The panel never tracks movement or automatically repeats a search. No discovery history, new dependency, additional map canvas, hosted database operation or deployment.

**Live checks.** Three server-side [Geoapify Places](https://apidocs.geoapify.com/docs/places/) requests within 2 km of a public map center near Shaniwar Wada, Pune, all returned HTTP 200. Of the returned features, 19 of 20 colleges, 17 of 17 libraries and 20 of 20 cafés passed filtering. The nearest eligible entries were Tilak Ayurveda Mahavidyalay (774 m), Siddharth Free Reading Room & Library (184 m) and Captain Coffee. (147 m). These are approximate straight-line distances from the query point. No private addresses or actual device fixes were used.

**Verification.** Lint, typecheck, production build, secret scan including browser assets and git diff whitespace check passed. 44 local tests passed. Native PostgreSQL concurrency skipped without initdb. Mocked tests cover strict request validation, shared budget denial, cancellation, response size and category checks, deduplication, distance ordering and missing data. The production preview passed 21 tests in one Chromium worker. A follow-up run passed two focused checks, one new late-fix cancellation test and an extended signed-in Favorites test with isolated PGlite. Desktop and mobile exercised center, pin and synthetic location searches, empty, denied, unconfigured and quota states, cancellation, keyboard dismissal, map selection, routing handoff and saving. Live OpenFreeMap and existing GPS, DIGIPIN and account regressions passed. The preview was stopped and port 3145 verified closed.

**Limitations.** Geoapify coverage and addresses vary. The panel filters unnamed features and labels missing addresses. A capped result list cannot establish completeness, opening hours or current availability. Only the three categories above were checked live. Browser device-location tests used synthetic fixes. The map displays one selected result at a time.

## Indian address search and DIGIPIN

Built on `2c3e459`. Search accepts survey, plot, house and unit identifiers, housing societies, landmark relations, localities, village and district terms, city variants and six-digit PINs. Autocomplete remains a single request. Explicit detailed searches can spend at most three shared credits, including the initial lookup. [Address matching and privacy](docs/architecture.md#indian-addresses-and-local-digipin-decoding) describes the confidence threshold, component matching, cancellation and privacy boundaries.

**Using a result.** An exact address needs building-level evidence. Approximate areas and nearby landmarks only move the map. Tap a point or select the map center, adjust it and choose **Use this pin**. Alternatively paste a ten-symbol DIGIPIN, check its grid center and confirm it. Confirmed pins use the existing directions, foreground guidance consent and Favorites flows. DIGIPIN decoding runs locally without a key. No new dependency, service, database operation on Neon, schema change or additional map instance.

**Real Geoapify checks.** Five budgeted server-side lookups across three searches, all HTTP 200. `411 001` returned the 411001 postal area in one request. `Shaniwar Wada, Pune 411001` returned Shaniwar Wada in one. The synthetic `S. No. 99999/88, Synthetic Test CHS, Baner, Pune 411045` returned no verified premises. The first two lookups included streets and conflicting postcodes. The third yielded Baner as an approximate locality. No real residence, device GPS or private route was used.

**Local checks.** Sequential lint, typecheck, production build and source/browser secret pattern scan passed. 40 tests passed with one native PostgreSQL concurrency test skipped because initdb was unavailable. Coverage includes three India Post reference examples, ambiguous or invalid codes, wrong numbers, wrong PINs, abbreviation variants, comma-free addresses, unrelated businesses, fallback admission and cancellation. Exact numbered building matches were checked using synthetic provider fixtures.

**Browser verification.** All 18 Chromium checks passed on the masked production preview with one worker. Desktop and mobile confirmed local decoding without a navigation request, invalid-code handling, cancellation, manual pin adjustment, route payloads and guidance consent. An isolated signed-in Better Auth and PGlite session saved and reopened a DIGIPIN Favorite. Tests used mocked routes and synthetic GPS alongside the live OpenFreeMap smoke test. Preview stopped.

**Limitations.** Geoapify may lack premise numbers, society names or postcode metadata. A miss can still produce no eligible results. A postal area cannot establish a building location. A DIGIPIN identifies a grid cell and does not verify an entrance or road access. For further verification use published public facilities with independently known survey numbers, check regional scripts and confirm entrance selection on a physical device. Existing live guidance remains beta.

## Foreground GPS and 2D turn guidance — beta

Built on `664cb2b`. Locate me retains one-shot positioning and adds an explicit live watch with reported accuracy, optional measured heading, pause, recenter and stop. For a selected destination or Favorite, open Directions, select a mode, choose Start navigation and confirm the location disclosure. Guidance uses current coordinates even if a preview origin was selected. The single existing MapLibre canvas and reusable route layers remain in use. No new dependency, hosted database operation or migration in this milestone.

[Guidance behavior and privacy](docs/architecture.md#foreground-navigation-beta) describe server validation, geometry projection, ETA, arrival and deviation thresholds. Live location alone does not send positions to Geoapify. Guidance shares only the current point and destination for route requests. Up to four requests per guidance session, including retries, with a 60-second automatic reroute cooldown and shared credit admission. Leaving the visible tab stops GPS. There is no movement log, background guidance or live traffic.

**Public landmark check.** Three budgeted Geoapify requests from the Eiffel Tower to the Arc de Triomphe returned HTTP 200 through the server handler. Walk returned 37 steps and 220 geometry points, bicycle 12 steps and 182 points, drive 7 steps and 133 points. No device GPS or private address was used. These verify the returned data format and validation, not navigation accuracy on the ground.

**Local checks.** Sequential lint, typecheck, tests, production build and source/browser secret pattern scan passed. 34 local tests passed. Native PostgreSQL concurrency skipped because initdb is unavailable. Synthetic tests cover invalid step ranges, malformed totals, projection, interpolation, accuracy and jitter. All 16 production preview tests passed in one Chromium worker with private settings masked. The preview was stopped. Six GPS browser checks used synthetic samples and mocked routing, including moving fixes with and without heading, stale and weak fixes, permission denial, pause/recenter, end and arrival, a Favorite, cancellation, network failure, cooldown and session ceiling, tab hiding and session invalidation.

**Remaining checks.** Test on physical HTTPS devices with consent before relying on the beta. Check sensor heading, browser permission changes, real GPS jitter, overpasses, loops, weak reception, battery use, thermal load and browser lifecycle behavior. ETA uses provider time and projected step progress. It may be inaccurate after stops or speed changes. The nearest route segment can be ambiguous and the route may end short of the chosen destination. Verify that deployment telemetry excludes request bodies and outbound URLs. No nearby discovery or Indian address fallback work.

## Saved Places — local review

Built on `64e554f`. Use the star on a selected search result or map pin to review its label and confirm saving. Open **Saved** to see Favorites, open a pin, rename it, remove it with confirmation or set a route endpoint. The drawer loads on demand, uses the existing map, supports keyboard and touch and respects reduced motion. No new dependency. No campus directory or expert discovery work.

**Data and access.** [Migration 0002](drizzle/0002_favorites.sql) adds only favorite and favorite_budget. The API reuses the live verified Better Auth session and restricted Drizzle connection. All reads and changes are owner-scoped. A session stamp rejects stale mutations. Each account has at most 50 unique points at six decimal places and a shared per-account burst of 15 requests with one permit every two seconds. Only confirmed saves store location data. [Architecture and approval gate](docs/architecture.md#saved-places).

**Confirmed locally.** Migration manifest check, sequential tests (31 passed, one native PostgreSQL check skipped without initdb), lint, typecheck, production build and source/browser secret pattern scan passed. Applied Drizzle migrations only to isolated in-memory PGlite. Two real local Better Auth sessions tested ownership, missing/expired/signed-out sessions, stale writes, duplicate coordinates, origin and input rejection, capacity, slot reuse and independent account budgets.

**Production preview.** All ten tests passed in one Chromium worker with hosted credentials masked. The Saved Places browser test routed requests to the actual Favorites and Better Auth handlers in the test process with PGlite and an in-memory mail sink. Covered keyboard dismissal and focus, guest and failure recovery, empty state, saving a manual pin and mocked named result, reopening, duplicate feedback, renaming, removal, choosing both endpoints, preserving a single canvas, a simulated cross-tab invalidation message and real local logout. Verified the route request with test endpoints, with no live Geoapify calls. Checked the drawer at desktop, 375 px, 320 px and landscape widths. The preview was stopped.

**Hosted development checkpoint (Dec 28).** Owner approved the additive 0002 migration and restricted runtime grants separately. Verified the local connection targets the existing development branch and prior journal hashes match 0000 and 0001. Created a seven-day copy-on-write rollback branch before applying only 0002 atomically, with matching journal hash and timestamp. Both tables and all three journal entries were verified. Production was untouched. Runtime checks confirmed SELECT/INSERT/DELETE on favorite and UPDATE only on name/updated_at; SELECT/INSERT on favorite_budget and UPDATE only on full_at. No owner/schema/database CREATE, TRUNCATE, owner change or budget DELETE rights. Read-only preflight confirmed transaction-local five-second timeout.

**Controlled hosted gateway test.** With owner approval, ran two real Better Auth synthetic signups, verifications and logins with an in-memory email sink against the restricted hosted development connection inside one outer transaction. Favorites save, list, rename, remove, duplicate rejection, unauthenticated rejection, cross-account isolation and stale stamp rejection passed. No actual email sent. Explicit rollback succeeded; queries scoped only to the synthetic accounts verified zero users, Favorites and budget rows remained. Auth admission was replaced by a test-only stub to avoid touching real shared auth-budget records. This is not an independent-connection concurrency or production deployment test. Real-device, hosted contention/committed persistence, auth admission and deployment checks remain pending.

## Named-place search and directions — earlier local review

Built on `bd772d9`. The existing MapLibre canvas now supports keyboard and touch place selection, addresses, local coordinate entry, pins, camera movement, two editable stops, swapping and walk/cycle/drive summaries. The route source and two line layers are reused and restored after style changes. The 1.5 render ratio and two zoom levels remain capped, with a 96-tile cache setting. GSAP panel motion respects reduced motion. No saved places, expert discovery or SkillSwaps work.

[Setup and limits](docs/architecture.md#named-places-and-directions) cover the server-only Geoapify gateway and persistent single-host quota. Initial automated browser tests used mocked successful provider responses; a later controlled local check used the newly configured free-tier Geoapify project key (see below). The real unconfigured path leaves coordinates and the basemap available. No hosted data, grants, credentials or provider settings changed. The hosted auth-budget migration already exists. **Do not reapply it.**

**Local checks** — Node 22.23.5, 2 GiB heap setting, sequential typecheck, lint and tests. 19 passed, native PostgreSQL concurrency skipped because local initdb was missing. Mocked gateway checks include query bias, coordinate ordering, modes, missing geometry, upstream errors, input rejection and shared ledger limits across connections and restarts. No physical-device memory measurement.

Production build and source/browser secret pattern scan passed. All seven production preview tests passed with one Chromium worker, private settings masked, live OpenFreeMap and mocked navigation successes. Reviewed desktop and mobile screenshots including route restoration in dark mode and the narrow attribution layout. Account dialog, keyboard selection, stale searches, mode changes, swap and unavailable routes were exercised. The preview was stopped.

**Live Geoapify checkpoint (December 28)** — All five server gateway checks returned HTTP 200: Shaniwar Wada in Pune, Eiffel Tower in Paris autocomplete, and walking, cycling and driving routes between two public Pune coordinates. Each route returned a nonempty MultiLineString, distance and duration. A separate live Chromium desktop flow selected a place, chose an origin and rendered a real route summary with two markers, one map canvas and zero page errors; the summary remained visible at 375px viewport width. The local server used masked hosted auth/mail settings and was stopped afterward. No hosted database changes or key values recorded.

### Search relevance follow-up

Live comparison of the previous provider ordering and the production loopback endpoint. Both modes returned HTTP 200 on the five final queries. Counts reflect this provider sample. Ordering lists place names, including repeated names.

| Query | Mode | Before | After |
|---|---|---|---|
| Cusrow Wadia Institute of Technology Pune | Search | Empty | Empty after one shorter lookup |
| Same | Autocomplete | K.E. SOCIETY rajarambapu institute of technology (Pimpri-Chinchwad) | Empty |
| Wadia collage Pune | Search | Bai Jerbai Wadia Library, N. M. Wadia Hospital, Wadia College, N Wadia Arts Building, N WADIA Science Building, N Wadia Arts Building | Wadia College (approximate) |
| Same | Autocomplete | Bai Jerbai Wadia Library, N. M. Wadia Hospital, Nm Wadia Institute Of Cardiology, Wadia College Flyover, NOWROSJEE WADIA COLLEGE, Wadia College | Wadia College (approximate) |
| Shaniwar Wada Pune | Search | Shaniwarwada, Shaniwar Wada | Shaniwar Wada |
| Same | Autocomplete | Shaniwarwada, Shaniwarwada, Shaniwar Wada, Nana Wada | Shaniwar Wada, Shaniwarwada |
| Eiffel Tower Paris | Search | Eiffel Tower | Eiffel Tower |
| Same | Autocomplete | Eiffel Tower, Eiffel Tower, Paris Eiffel Tower, Novotel Paris Centre Eiffel Tower, Canopy by Hilton Paris Eiffel Tower | Eiffel Tower, Paris Eiffel Tower |
| 221B Baker Street London | Search | 221B Baker Street | Sherlock Holmes Museum, 221B Baker Street, London, NW1 6XE, United Kingdom |
| Same | Autocomplete | 221B Baker Street | 221B Baker Street |

The Wadia College result has 19, Bund Garden Road, Pune - 411001, MH, India in both modes. Geoapify reports Dhole Patil Rd in search and Somwar Peth in autocomplete. No verified CWIT building was returned. No alias or replacement coordinates were added. No-match guidance, spelling tolerance, address evidence, duplicate suppression and fallback limits are covered by [local tests](tests/navigation.mjs) and [browser regressions](tests/navigation.spec.mjs). Typecheck, lint, production build and browser bundle pattern scan passed. 30 tests passed, one native database test skipped (no initdb), eight Chromium checks passed using one worker. Preview stopped.

**Remaining verification**
1. Test more street addresses, provider availability errors and dashboard credit usage. Compare distances and times across more routes and destinations without recording sensitive URLs.
2. Check real mobile keyboards and touch, non-Chromium engines, cancellation under network loss and physical device memory. Review outbound URL redaction, trusted ingress and shared quota storage before any multi-host deployment.
3. Hosted authentication remains separate and approval-gated. Confirm bounded server timeout, then test cross-process admission, persistence, contention, recovery and two-session reset revocation on an isolated branch. No hosted tests were run for this milestone.

## Prior account and map checkpoints

## December 28 readiness checkpoint

- Re-ran the existing local test suite: 13 passed, one native PostgreSQL test skipped because `initdb` was unavailable. Lint, typecheck, migration manifest check and source/browser secret pattern scan passed.
- Reduced MapLibre off-screen tile retention from five to two zoom levels; capped the WebGL render pixel ratio at 1.5. Added a unit test for these bounds. This limits resource growth; physical-device RAM savings have not been quantified.
- Guest-mode loopback preview with private settings explicitly masked passed all four browser regressions, including real OpenFreeMap, responsive controls and account panel. The preview was stopped afterward.
- Read-only Neon inspection confirmed the configured runtime role already has the auth-budget table and function and the required SELECT/INSERT/UPDATE/EXECUTE grants. No excessive table privileges, schema/database CREATE privileges or elevated role flags were found. The observed server-side statement timeout was zero; set and verify a bounded execution timeout before controlled hosted tests. No hosted migration, permissions or records were changed.

## Milestone 3 — account foundation

**Implemented and verified locally:** Better Auth 1.7.32 with Drizzle ORM 0.45.4, Drizzle Kit 0.31.11 and test-only PGlite 0.6.4. Applied the generated SQL to in-memory PostgreSQL. Checked installed core fields, relationships, duplicate prevention, signup, resend, verification, verified-only login, profile isolation, session expiry/revocation, logout, expired and replayed reset rejection, reset invalidation and Google state/PKCE URL construction. Tests capture mail in memory. Resend error paths use a mocked HTTP transport. Zod 4.6.7 validates input. Public maps and guest account views run without credentials.

**UI and reviews:** GSAP 3.15.1 and @gsap/react 2.1.2 animate the lazy account dialog with reduced-motion support. Chromium tests covered keyboard, disabled controls, narrow/landscape layout, preserved canvas/selection/center and duplicate-submit prevention against a delayed rejection. Fixed focus restoration after Escape. Both account browser tests passed in development and production. Existing map regression passed in development. No physical devices or other browser engines tested. Logged-in visual states, real autofill and virtual keyboards still need live review.

**Checks:** Local PGlite tests cover admission, bounded cleanup and auth regressions. Native multi-connection tests require local PostgreSQL server binaries; serialized PGlite results cannot establish distributed correctness. Browser coverage includes retry feedback and the public map. No GitHub workflow or full-history scan executed.

**Previously reported manual development checks:** Neon connectivity, original authentication schema migration, separate migration and restricted runtime roles, Google OAuth, email/password signup, real Resend verification delivery, email verification, password login, session persistence and logout, recovery, old-password rejection and reset-token replay rejection succeeded. An earlier reset left unexpected sessions; the cause remains unknown. A controlled credential-account retest went from two active sessions to zero, followed by reported successful new-password login. Better Auth 1.7.32 package inspection confirmed transactional session deletion with `revokeSessionsOnPasswordReset`; cookie caching remains disabled. No extra session deletion was added.

**Otherwise unverified / deployment blockers:** ongoing hosted role verification, distributed rate limits, reverse proxy and CSP hardening, reliable post-response mail execution, concurrent database tests and Cloudflare/OpenNext runtime. See [security](SECURITY.md). No RLS claim. No known blocking guest-map defect. The account dialog checks configuration on opening; flags do not prove connectivity.

**Pending account work** includes controlled hosted verification, account deletion, federation and provider linking.

## Milestones 1–2 — retained baseline

**Implemented and verified**

- Standalone App Router shell, strict TypeScript, Tailwind, npm lockfile, ignored secret paths, optional public settings, header configuration and local scanning. No credentials required.
- Chromium on Linux rendered real OpenFreeMap vector tiles in both styles. Verified pan, zoom, touch selection, keyboard coordinate submission, preserved canvas and pin across style change, dialog Escape/focus restoration, synthetic one-shot geolocation and denial, and WebGL-disabled feedback. Reviewed desktop and mobile screenshots. Fixed worker resolution, map sizing and low dark-style contrast.
- Playwright live smoke passed in development and against the production build using software WebGL. Control bounds and page width checked at 320, 375, 390, 430, 768 (landscape), 1024, 1280, 1440 and 1920 CSS pixels. No device performance benchmark.
- Three unit tests, lint, typecheck, production build, Git diff check, ignore/tracking checks, source and browser pattern scans passed. npm audit reported zero known vulnerabilities. Clean `npm ci` verified from copied manifests using local npm cache. GitHub workflow has not run. No full-history scanner run.

**Implemented but not independently verified:** zero pitch constraints and extrusion filtering, rotation/reset, full screen, context restoration, interrupted network recovery, physical sensor accuracy, other browser engines and physical platforms. Permission timeout and unavailable guidance unit-tested only. No formal accessibility certification.

**Configuration-dependent:** WebGL 2, network and provider availability; secure context, browser permission and device services for location. OpenFreeMap can infer viewed regions. No persisted positions. See [configuration](docs/architecture.md).

**Known limitations and security:** ESLint 9 is deprecated; the React lint plugin currently declares support through 9. Revisit when compatible. Static CSP permits inline scripts; evaluate nonces before authenticated pages. Pattern scans are limited. No live tracking, offline support or service guarantees. No known blocking map defect from the tested scenarios.

**Deferred map features:** marketplace and installable PWA. Public map use requires no keys.
