import Document from "../Document";

export const metadata = { title: "Terms of Use · SkillMap draft" };

export default function Terms() {
  return (
    <Document
      page="terms"
      summary="SkillMap is a beta for exploring places and planning journeys. These draft terms explain current limitations. They have not been adopted as a final agreement."
      sections={[
        {
          id: "places",
          title: "Choosing a destination",
          body: (
            <>
              <p>
                Map records can be incomplete or outdated. An approximate address may identify only a
                locality. A DIGIPIN points to a grid cell. Confirm the destination, access point and public
                access before you travel.
              </p>
              <p>
                Search, map tiles and nearby results depend on external providers. Outages, usage limits or
                missing configuration can interrupt them. A map marker does not confirm that a place is open
                or suitable for a meeting.
              </p>
            </>
          ),
        },
        {
          id: "guidance",
          title: "Directions and live guidance",
          body: (
            <>
              <p>
                Distance, turns and arrival times are estimates. GPS can drift, reroutes can change the path
                and guidance stops when the tab is hidden. Check current signs, closures and local
                restrictions. Stop somewhere safe before using the controls.
              </p>
              <p>
                SkillMap does not provide live traffic or emergency assistance. Do not rely on it as your only
                means of navigation in an emergency.
              </p>
            </>
          ),
        },
        {
          id: "estimates",
          title: "Road comfort and transit",
          body: (
            <>
              <p>
                Fastest compares the routes returned. Smoothest and Balanced use limited OpenStreetMap
                ratings. Unrated streets remain unknown. Neither a rating nor an edit date guarantees current
                road conditions or safety. Simulated reports have no effect on rankings.
              </p>
              <p>
                Transit coverage varies by region. Community schedules, walking times and fares may differ
                from actual service. Check departures, accessibility and prices with the operator. An
                estimated fare is not a booking or a guaranteed price.
              </p>
            </>
          ),
        },
        {
          id: "accounts",
          title: "Accounts and shared devices",
          body: (
            <>
              <p>
                Keep your sign-in credentials and recovery links private. Sign out on shared devices and
                review saved places before showing your map to others. Avoid saving private addresses or
                identifying other people without their permission.
              </p>
              <p>
                Sign-in, email recovery, Favorites and optional expert discovery depend on the services
                configured for this installation. Opening an external profile does not secure a meeting.
                Review the receiving service’s terms before continuing.
              </p>
            </>
          ),
        },
        {
          id: "status",
          title: "Data sources and draft status",
          body: (
            <>
              <p>
                OpenFreeMap supplies the basemap using OpenMapTiles and OpenStreetMap data. Geoapify provides
                configured search and road routing. Keep source credits visible and check each provider’s
                licensing terms before reusing data.
              </p>
              <p>
                The operator’s identity, contact process, eligibility rules and final legal terms still need
                review. The Privacy Policy draft explains current data use and missing controls.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
