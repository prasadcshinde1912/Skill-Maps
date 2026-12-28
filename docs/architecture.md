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

## Named places and directions

Set only the private `GEOAPIFY_API_KEY` in ignored `.env.local` and restart Node 22.23.5. Use a dedicated project key. There is no automatic provisioning. Without a key, coordinates, map pins and the basemap work. The account gateway, its admission policy and Neon are independent.

The same-origin JSON POST at `/api/navigation` accepts only autocomplete/search text or two [longitude, latitude] points and a mode. Search sends partial text after 450 ms (3–160 characters) to [Geoapify autocomplete](https://apidocs.geoapify.com/docs/geocoding/address-autocomplete/). Submit uses [forward geocoding](https://apidocs.geoapify.com/docs/geocoding/forward-geocoding/). Pune proximity and India bias allow results worldwide. Selecting both stops sends coordinates to [routing](https://apidocs.geoapify.com/docs/routing/) in latitude,longitude order. Only the selected mode is requested. Distances and times are rounded from metric provider values. No traffic, turn guidance or GPS tracking. The browser never contacts Geoapify directly. Keep request bodies and outbound URLs out of logs and traces. The app does not save searches or routes.

A Node built-in SQLite ledger in ignored `.navigation.db` shares attempts between local workers and restarts. It stores only row IDs, timestamps and credit counts. Use one writable persistent working directory on a local disk. Admission fails closed on ledger errors. The rolling caps are four attempts per second and 2,400 credits per 24 hours. Search costs one. Each route reserves 100 credits, settling to one plus one per complete 500 km on success. Unknown outcomes keep the reservation. Old entries expire on subsequent admission. No automatic retries. Compare with [Geoapify pricing](https://www.geoapify.com/pricing/) before enabling. These are conservative local limits, not a provider billing guarantee. Other consumers, independent filesystems, deleting the ledger and provider policy changes invalidate the assumptions. Before scaling use atomic shared storage across hosts, verify proxy origin handling and add trusted ingress limits against quota starvation. Node SQLite is experimental in this runtime. No new package or hosted migration.

### Search relevance

The server ranks up to six candidates from each [forward search](https://apidocs.geoapify.com/docs/geocoding/forward-geocoding/) or [autocomplete](https://apidocs.geoapify.com/docs/geocoding/address-autocomplete/) response. Geoapify's `rank.match_type` describes address granularity. Even a full match may have zero confidence. The matcher first checks the query against the provider name, address and locality. It weights distinctive words more heavily than generic facility types and considers confidence, granularity and Pune locality when ordering eligible results. It allows a final autocomplete prefix and limited spelling errors in longer words. Numeric tokens require exact evidence. There is no custom alias or coordinate database.

An explicit search with no eligible results may make **one** shorter lookup after dropping connectors or generic terms, retaining at least two tokens. It shares the original deadline and cancellation signal and must reserve its own credit. The original query still determines eligibility. Autocomplete, upstream errors and quota denials never trigger a retry. Typo and fallback results carry an approximate label. An empty set means no trustworthy match in the returned sample. Sparse coverage, incomplete addresses and transliterations can still cause misses.
