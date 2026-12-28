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

The same-origin JSON POST at `/api/navigation` accepts autocomplete/search text, a nearby category with center and radius, or two [longitude, latitude] points and a mode. Search sends partial text after 450 ms (3–160 characters) to [Geoapify autocomplete](https://apidocs.geoapify.com/docs/geocoding/address-autocomplete/). Submit uses [forward geocoding](https://apidocs.geoapify.com/docs/geocoding/forward-geocoding/). Pune proximity and India bias allow results worldwide. Selecting both stops sends coordinates to [routing](https://apidocs.geoapify.com/docs/routing/) in latitude,longitude order. Only the selected mode is requested. Distances and times are rounded from metric provider values. No live traffic. Optional foreground guidance is described below. The browser never contacts Geoapify directly. Keep request bodies and outbound URLs out of logs and traces. The app does not save searches or routes.

A Node built-in SQLite ledger in ignored `.navigation.db` shares attempts between local workers and restarts. It stores only row IDs, timestamps and credit counts. Use one writable persistent working directory on a local disk. Admission fails closed on ledger errors. The rolling caps are four attempts per second and 2,400 credits per 24 hours. Search costs one. Each route reserves 100 credits, settling to one plus one per complete 500 km on success. Unknown outcomes keep the reservation. Old entries expire on subsequent admission. No automatic retries. Compare with [Geoapify pricing](https://www.geoapify.com/pricing/) before enabling. These are conservative local limits, not a provider billing guarantee. Other consumers, independent filesystems, deleting the ledger and provider policy changes invalidate the assumptions. Before scaling use atomic shared storage across hosts, verify proxy origin handling and add trusted ingress limits against quota starvation. Node SQLite is experimental in this runtime. No new package or hosted migration.

### Search relevance

The server ranks up to six candidates from each [forward search](https://apidocs.geoapify.com/docs/geocoding/forward-geocoding/) or [autocomplete](https://apidocs.geoapify.com/docs/geocoding/address-autocomplete/) response. Geoapify's `rank.match_type` describes address granularity. Even a full match may have zero confidence. The matcher first checks the query against the provider name, address and locality. It weights distinctive words more heavily than generic facility types and considers confidence, granularity and Pune locality when ordering eligible results. It allows a final autocomplete prefix and limited spelling errors in longer words. Numeric tokens require exact evidence. There is no custom alias or coordinate database.

An explicit ordinary place-name search with no eligible results may make **one** shorter lookup after dropping connectors or generic terms, retaining at least two tokens. It shares the original deadline and cancellation signal and must reserve its own credit. The original query still determines eligibility. Autocomplete, upstream errors and quota denials never trigger a retry. Typo and fallback results carry an approximate label. An empty set means no trustworthy match in the returned sample. Sparse coverage, incomplete addresses and transliterations can still cause misses.

### Indian addresses and local DIGIPIN decoding

Address searches normalize common abbreviations, Devanagari digits, punctuation, city spelling variants and split PIN codes. Geoapify receives normalized search text. Autocomplete gets one lookup. An explicit detailed address search can spend at most three credits including the initial lookup, under the same ten-second deadline. A failed match can drop premise details, use a locality or landmark boundary, or query a standalone six-digit PIN with India's postcode filter. Each attempt requires admission. Errors, cancellation and quota denial stop the sequence. A matching postcode is required when supplied. Bare six-digit searches default to India. Include country and city for international postal searches.

“Exact address” requires a building with matching premise numbers, full address match, confidence of at least 0.9 at building level when supplied (otherwise overall confidence), and evidence for the remaining query tokens. Survey and plot identifiers must appear with their type. This is a conservative provider match and cannot establish legal parcel boundaries, entrances or deliverability. A broader locality or landmark only moves the camera. Tap a point or select the map center, then confirm before using it. No interpolated house numbers or synthetic coordinates.

The browser decodes [India Post's final DIGIPIN grid](https://github.com/INDIAPOST-gov/digipin/blob/main/src/digipin.js) using ten base-four subdivisions per axis. The UI accepts continuous codes and the 3–3–4 grouping in the [technical document, page 8](https://www.indiapost.gov.in/VAS/DOP_PDFFiles/DIGIPIN%20Technical%20document.pdf#page=8). The result is a grid-cell center rounded to six decimal places. Review or move it before confirming. A valid code cannot confirm a building, road access or even land. Pasting a complete valid DIGIPIN bypasses autocomplete and forward geocoding. Ordinary partial text may trigger autocomplete, so paste the entire code or start with “DIGIPIN”. OpenFreeMap receives tile requests for the viewed area. A confirmed pin follows the existing directions, guidance and explicit Favorite save flows. Saving can store the DIGIPIN as the chosen label and its grid center as the address. No additional storage or provider.

## Saved places

Favorites use the existing Better Auth session, PostgreSQL pool and Drizzle schema. The drawer loads only when opened. A user must select a result or map pin, press the star and confirm a name. There is no automatic import of recent searches, routes or device positions. Opening a favorite moves the existing map. Directions uses it as a destination or fills the active route field. OpenFreeMap still receives tile requests and Geoapify receives coordinates when routing.

The Node POST handler at `/api/favorites` checks the configured trusted origin, JSON body size (8 KiB), strict action shape, verified email and live session. Actions are list, save, rename and remove. The owner comes exclusively from the session. A session-bound HMAC returned with the list prevents stale writes from following a cookie change. The stamp cannot authenticate a request. No user ID or session token is returned. Responses are private and no-store. A missing row and another owner's row both return 404. This is application authorization, with no RLS claim.

Each entry contains a UUID, owner, slot, name (1–100 characters), address (up to 600), approximate flag, integer millionths of degrees and timestamps. Unique owner/point and owner/slot constraints with slots 1–50 enforce duplicate and capacity limits. Rename only changes the label. Removal deletes the row. Deleting an owner cascades to both new tables. Database backups may retain deleted data. Keep bodies, cookies and database values out of logs.

All validated authenticated operations share an independent per-owner admission row. An atomic PostgreSQL upsert permits a burst of 15 with one refill per two seconds. Its row lock serializes slot selection through transaction commit. Accepted attempts include conflicts and missing rows. Denials return 429 with Retry-After 2. Budget state is one timestamp per owner who uses the drawer. This does not replace trusted ingress limits or protect against flooding before session verification.

The list and drafts live in drawer memory. Esc closes the native modal. Closing aborts outstanding fetches. Local account changes, session expiry, page hide and same-origin tab notifications clear private selections and routes. Cross-tab notifications require BroadcastChannel. Server-side revocation on another device is detected on a subsequent authenticated request. No persistent client cache or background polling.

### Hosted approval gate

Migration `drizzle/0002_favorites.sql` and the restricted runtime grants are applied to the existing development branch only, with a rollback copy and matching journal verified. Production still requires approval and rollout checks. No startup migration. Review the backed-up development branch, existing journal through 0001, schema, timeout and pending migration set before authorizing any change. Do not reapply the auth budget. The development runtime has SELECT/INSERT/DELETE on favorite, UPDATE limited to name and updated_at, SELECT/INSERT on favorite_budget and UPDATE limited to full_at, with no owner, DDL or migration privileges. A rollback-only two-account hosted gateway smoke passed; see the development checkpoint. Verify isolation with two controlled accounts, concurrent saves at capacity, duplicate races, logout, revocation and cleanup before release. The existing authentication and map features can run without the new migration. The drawer reports unavailability if the tables are missing.

## Foreground navigation beta

The [browser geolocation watch](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/watchPosition) starts only after confirmation in a secure, visible context. Locate once remains separate. The dot, accuracy circle and optional browser-reported heading reuse the MapLibre device marker. A missing heading or stationary reading hides the arrow. Map panning pauses follow. Recenter resumes it. Location alone never sends fixes to Geoapify. OpenFreeMap still serves tiles for the viewed area. Browser and OS location services have their own privacy behavior.

Starting guidance from Directions replaces the preview origin with a fresh fix after a separate disclosure. The initial request, retries and reroutes use the same validated server endpoint and shared credit ledger. Only the current point, destination and selected mode go in the routing request. [Geoapify Routing](https://apidocs.geoapify.com/docs/routing/) supplies English instruction text, maneuver types, geometry, distances and times. One waypoint pair means one leg. The gateway bounds the response and validates geometry, totals and contiguous step ranges, including a terminal zero-length arrival step. Without instructions a geometry-only preview may still work. Guidance needs actual steps.

Progress projects the latest reliable fix onto the polyline with a small continuity preference at crossings. It interpolates provider distance and time within the active step. ETA is an estimate without traffic. Parallel roads, overpasses, loops and GPS jumps can misidentify a segment. Route-end confirmation needs two fixes at least two seconds apart, both within 20 m of the final geometry point and within the last 20 m along the line, with reported accuracy at most 20 m. The routed endpoint can differ from the requested pin. Arrival clears the watch.

Fixes 15 seconds old or worse than 35 m accuracy pause guidance. Rerouting requires at least three qualifying samples over ten seconds, accuracy at most 25 m, deviation exceeding both 55 m and 2.5 times reported accuracy, and at least 60 seconds since the last request. No timer-driven route requests. A failed request requires a manual retry. A guidance session allows four total attempts including the initial route, retries and reroutes. This UI limit complements the server budget and resets when a new session is explicitly started.

Stop, tab hide, page hide, logout and unmount release the watch, requests, timers and listeners. End navigation clears the route and returns the camera to the configured start. No route or GPS history is written to storage. The existing budget ledger contains timestamps and credit counts only. Keep URL tracing and request-body logging disabled. No voice, background navigation or physical-device reliability claim.


### Nearby places

Open Nearby beside the map center readout when live tracking is off. The panel captures the current map center and the selected destination, if any. It sends nothing to Geoapify until Search. Current location requests a fresh one-time browser fix only after consent. It rejects fixes older than 15 seconds, outside map bounds or with reported uncertainty larger than the search radius. Browser geolocation cannot cancel a pending single fix, so cancelling discards the callback. The panel aborts requests when closed, hidden or reset. No watch, movement trigger, automatic retry, pagination or discovery history.

The existing navigation POST gateway accepts one of ten categories and a radius of 500, 1000, 2000 or 5000 metres. It sends the chosen point, category and radius to the [Geoapify Places API](https://apidocs.geoapify.com/docs/places/) with a circular filter, proximity bias and limit of 20. Each attempt reserves one credit in the same SQLite ledger as search and routing. The API key stays server-side. The response contains only name, address, point and rounded straight-line metres. SkillMap filters invalid, unnamed, unrelated, duplicate and out-of-range features. The list is a sample and cannot establish availability, opening hours or completeness.

Select a result to display the existing map marker. Directions sets the destination and leaves the origin to the user. Saving opens the existing Favorites confirmation. Neither action automatically shares the search center as a route origin. Only an explicit save persists a place. OpenFreeMap still serves the viewed map area.
