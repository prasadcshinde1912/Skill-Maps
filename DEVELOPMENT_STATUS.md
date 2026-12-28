# SkillMap checkpoint — 2026-12-25

Milestones 1 and 2 approved. **Milestone 3 remains open.** Shared PostgreSQL admission is implemented locally; [hosted migration, grants and controlled verification](docs/accounts.md#hosted-checkpoint--approval-required) await explicit approval.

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

**Otherwise unverified / deployment blockers:** hosted least-privilege roles, distributed rate limits, reverse proxy and CSP hardening, reliable post-response mail execution, concurrent database tests and Cloudflare/OpenNext runtime. See [security](SECURITY.md). No RLS claim. No known blocking guest-map defect. The account dialog checks configuration on opening; flags do not prove connectivity.

**Next:** only after approval, apply `0001_auth_budget` on an isolated development branch, verify restricted access, and test independent processes, persistence, cooldowns, contention and authentication. Milestones 4–9, account deletion, federation and provider linking are not implemented.

## Milestones 1–2 — retained baseline

**Implemented and verified**

- Standalone App Router shell, strict TypeScript, Tailwind, npm lockfile, ignored secret paths, optional public settings, header configuration and local scanning. No credentials required.
- Chromium on Linux rendered real OpenFreeMap vector tiles in both styles. Verified pan, zoom, touch selection, keyboard coordinate submission, preserved canvas and pin across style change, dialog Escape/focus restoration, synthetic one-shot geolocation and denial, and WebGL-disabled feedback. Reviewed desktop and mobile screenshots. Fixed worker resolution, map sizing and low dark-style contrast.
- Playwright live smoke passed in development and against the production build using software WebGL. Control bounds and page width checked at 320, 375, 390, 430, 768 (landscape), 1024, 1280, 1440 and 1920 CSS pixels. No device performance benchmark.
- Three unit tests, lint, typecheck, production build, Git diff check, ignore/tracking checks, source and browser pattern scans passed. npm audit reported zero known vulnerabilities. Clean `npm ci` verified from copied manifests using local npm cache. GitHub workflow has not run. No full-history scanner run.

**Implemented but not independently verified:** zero pitch constraints and extrusion filtering, rotation/reset, full screen, context restoration, interrupted network recovery, physical sensor accuracy, other browser engines and physical platforms. Permission timeout and unavailable guidance unit-tested only. No formal accessibility certification.

**Configuration-dependent:** WebGL 2, network and provider availability; secure context, browser permission and device services for location. OpenFreeMap can infer viewed regions. No persisted positions. See [configuration](docs/architecture.md).

**Known limitations and security:** ESLint 9 is deprecated; the React lint plugin currently declares support through 9. Revisit when compatible. Static CSP permits inline scripts; evaluate nonces before authenticated pages. Pattern scans are limited. No live tracking, offline support or service guarantees. No known blocking map defect from the tested scenarios.

**Deferred map features:** named-place search, routing, saved places, marketplace and installable PWA. Public map use requires no keys.
