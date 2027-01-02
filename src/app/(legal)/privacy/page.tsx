import Document from "../Document";

export const metadata = { title: "Privacy Policy · SkillMap draft" };

export default function Privacy() {
  return (
    <Document
      page="privacy"
      summary="You can explore the map without signing in or sharing your device location. This draft describes the beta as it works today. Some privacy controls are still missing."
      sections={[
        {
          id: "maps",
          title: "Maps and searches",
          body: (
            <>
              <p>
                Opening the map loads styles and tiles directly from OpenFreeMap. It can see your IP address
                and infer the area you view, even with location turned off. Zooming in can narrow that area
                considerably.
              </p>
              <p>
                Automatic search suggestions are on by default. Unless you turn them off in Map privacy controls,
                SkillMap sends partial place and address text to Geoapify after you pause typing, starting at
                three characters. Pressing Enter or Search submits your query and may trigger broader searches.
                Turn off suggestions at any time. The browser stores only your preference, not your search text,
                and remembers it on reload when storage is available. Avoid entering private details.
                You can drop a pin instead.
              </p>
              <p>
                In supported regions, the browser also searches a public OpenStreetMap index from SkillMap.
                The download identifies the region. Your query and map center stay out of that download request.
                The browser uses the center to rank suggestions without asking for GPS. Opening a correction link
                visits OpenStreetMap for the selected public feature. Notes there are public, so omit personal details.
              </p>
              <p>
                SkillMap reads complete coordinates and DIGIPINs locally. Incomplete text may trigger
                suggestions only if enabled. Choosing two stops for road directions sends their coordinates and travel mode
                through SkillMap to Geoapify. Changing modes or comparing routes can send them again.
              </p>
              <p>
                Nearby Places sends the chosen center, radius and category through SkillMap to Geoapify when
                you search. Choose the map center or a pin to avoid using GPS.
              </p>
            </>
          ),
        },
        {
          id: "location",
          title: "Device location",
          body: (
            <>
              <p>
                Use Locate me for one position, or Start live location for updates while the map is visible.
                The browser may ask for permission or remember an earlier choice. SkillMap uses coordinates,
                accuracy and available heading to show your position. Location display alone does not send GPS
                coordinates to Geoapify.
              </p>
              <p>
                Starting guidance sends your position and destination to Geoapify through SkillMap. Moving off
                route may trigger limited reroutes with a new position. Choosing current location for a nearby
                search shares a one-time position for that search.
              </p>
              <p>
                Choose <strong>Stop</strong> or <strong>End navigation</strong>, or hide the tab, to end live
                updates. Revoke location permission in your browser’s site settings to block future access.
                Map privacy controls also stop GPS, discard pending location fixes and clear unsaved map
                selections. Saved places are unchanged. This cannot recall data already sent.
              </p>
            </>
          ),
        },
        {
          id: "account",
          title: "Accounts and sign-in",
          body: (
            <>
              <p>
                SkillMap uses Better Auth and PostgreSQL for accounts. Records include your display name,
                email and verification status, account identifiers, timestamps and sessions. Password accounts
                store a salted password hash. Where email is enabled, Resend processes your address and
                message, including verification or recovery links.
              </p>
              <p>
                Choosing Google sign-in opens Google. SkillMap may receive profile details, including a
                picture, verified email, provider ID and tokens. The tab can keep map zoom and bearing for the
                return trip. SkillMap reads and clears this entry on return and ignores it after ten minutes.
              </p>
              <p>
                A session cookie keeps you signed in. Sessions expire after seven days. In Account, you can
                edit your display name, revoke other sessions or sign out. Signing out leaves your account and
                Favorites in place. To permanently delete your account, request a one-time code at your
                verified email and confirm from the same signed-in session.
              </p>
            </>
          ),
        },
        {
          id: "favorites",
          title: "Favorites and road reports",
          body: (
            <>
              <p>
                Confirming Save favorite stores the name, address, coordinates, approximate-match flag and
                timestamps under your account. This can identify sensitive locations. Use Saved places to
                rename or remove an entry. Removal deletes the active record. Copies may remain in backups.
              </p>
              <p>
                Road reports are a simulation. Your browser stores a public road ID, issue and date under a
                demo profile. Anyone using that browser can switch profiles. Reports are ignored after 30 days
                and removed on the next successful write. Use the demo’s clear control or clear site data to
                remove them sooner.
              </p>
            </>
          ),
        },
        {
          id: "sharing",
          title: "Other services",
          body: (
            <>
              <p>
                Where expert discovery is enabled, searching sends SkillSwaps the subject, radius and center
                rounded to three decimal places through SkillMap. This can still reveal a small area. Opening
                an external profile or railway site takes you to that service. Standalone staging disables
                expert discovery.
              </p>
              <p>
                Hosting, map, email and sign-in services may process technical details such as network
                addresses and request times. Their retention periods and processing locations have not been
                confirmed for a hosted release.
              </p>
            </>
          ),
        },
        {
          id: "controls",
          title: "Retention and missing controls",
          body: (
            <>
              <p>
                SkillMap does not save a search, route or GPS movement history. To limit abuse, it stores
                request times and credit usage, keyed account rate-limit slots and per-user Favorites limits.
                Expiry of a session or quota does not guarantee that its database records have been deleted.
              </p>
              <p>
                Self-service account deletion requires available email delivery, a verified account session and explicit
                confirmation. It deletes the active profile, linked sign-in records, Favorites and sessions.
                Copies may remain in backups or provider records. General consent withdrawal, assisted recovery
                and erasure, a reviewed retention schedule and a verified privacy contact and complaints
                process are still missing.
              </p>
              <p>
                SkillMap does not verify age or obtain verified parental consent. Under-18 safeguards remain
                unresolved. Avoid sharing a child’s location or personal details.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
