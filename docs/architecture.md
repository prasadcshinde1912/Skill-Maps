# Runtime and configuration

The App Router statically renders the shell. `src/map/Explorer.tsx` owns transient controls, permission prompts and cleanup. Its browser-only import creates one MapLibre engine per mount. Style changes reuse the canvas and two independent DOM markers; camera position lives in MapLibre. The render pixel ratio is capped at 1.5 and off-screen tile-cache retention is two zoom levels (rather than five). This limits drawing buffer and cached tile growth on smaller devices without changing map data or controls; real device memory savings must still be measured. The worker script copies the pinned package's worker assets during predev/prebuild to avoid bundler-relative module resolution. The lazy account dialog uses a separate dynamic Node route. No device history, service worker or marketplace connection is active.

`src/map/config.ts` defines the basemap boundary and `[longitude, latitude]` tuple. The UI reverses this order. Web Mercator limits the latitude to approximately ±85.051129°. Styles are flattened before rendering. Alternative providers require explicit URL, attribution, license and CSP review including glyphs, sprites, workers and tiles. No arbitrary proxy. Revisit clustering when adding result sets.

All variables are optional now. Public settings are built into browser code; use only public values. Invalid map settings fall back to defaults.

| Public variable | Stage | Source and purpose |
|---|---|---|
| NEXT_PUBLIC_APP_NAME | 1 | Operator's short title, defaults to SkillMap |
| NEXT_PUBLIC_APP_URL | reserved | Operator's public origin, unused |
| NEXT_PUBLIC_INITIAL_CENTER | 2 | Operator's public fallback latitude,longitude; defaults to central Pune |
| NEXT_PUBLIC_MAP_STYLE_URL | 2 | OpenFreeMap `https://tiles.openfreemap.org/styles/liberty` or replace `liberty` with `bright` or `positron` |
| NEXT_PUBLIC_DARK_MAP_STYLE_URL | 2 | Same base with `dark` (default, contrast adjusted) or `fiord` |
| NEXT_PUBLIC_SATELLITE_STYLE_URL | future | Reserved for licensed public imagery; unused |

Private server variables below are optional for public maps. [Account configuration](accounts.md) describes the active milestone 3 requirements.

| Private variables | Stage | Conditional requirement and source |
|---|---|---|
| DATABASE_URL | 3 | Accounts: obtain least-privilege runtime connection from [Neon](https://neon.com/docs/connect/connect-from-any-app) or PostgreSQL administrator |
| DATABASE_URL_UNPOOLED | 3 | Direct connection for the explicit migration command only; separate migration role |
| AUTH_REFILL_FACTOR | 3 | Optional shared integer 1–4 multiplying admission refill intervals; see [policy](accounts.md#shared-admission-policy) |
| BETTER_AUTH_SECRET, BETTER_AUTH_URL | 3 | Accounts: generate a unique secret locally with a cryptographically secure generator and set the trusted instance origin using [Better Auth guidance](https://www.better-auth.com/docs/installation) |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET | 3 | Optional Google login: create a web OAuth client in Google Cloud Console for the instance's verified callback |
| RESEND_API_KEY, EMAIL_FROM | 3 | Email flows: create a sending key and verify a sender domain in [Resend](https://resend.com/); test senders have recipient restrictions |
| GEOAPIFY_API_KEY | 4–5 | Search and routing: obtain a project key at [Geoapify](https://myprojects.geoapify.com/); check quota, modes, attribution and retention before enabling |
| SKILLSWAPS_INTEGRATION_ENABLED, SKILLSWAPS_API_BASE_URL | 7 | Disabled. Only an authorised operator can supply a future verified contract and base URL |

PostGIS evaluation waits for spatial queries. Future federation with SkillSwaps' Supabase accounts requires verified identity contracts, deliberate linking and consent. Never assume shared sessions, share passwords or secrets, transfer tokens in URLs or merge by email.
