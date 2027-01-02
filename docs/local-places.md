# Regional place search

## Source and coverage

The [Pune extract](../public/places/pune-20270102.json) is a derived database © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), shared under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The release includes feature IDs, source names, selected aliases, representative points and limited context. The [queries and importer](../scripts/places/) are public. Keep the attribution, public download and share-alike notice with redistributions. No Geoapify results are stored in this data.

Snapshot 2027-01-02T12:16:51Z covers a rectangle within Pune district, longitude 73.69–74.02, latitude 18.40–18.76. It includes parts of Pune and Pimpri-Chinchwad and surrounding areas. This is a sample of named features. It does not cover every road, entrance, village, apartment, address or alias. Counts are records, including multiple road segments. A source match verifies provenance only. There has been no on-site survey.

- Nodes use mapped coordinates. Public landmarks and collective housing areas mapped as ways or relations use the Overpass bounding-box center. It can lie outside the feature. Street records use actual vertices on named ways. All local matches are approximate. A landmark needs confirmation. Streets, societies and areas require a user-selected pin.
- The importer omits full addresses, house-number fields, contacts, contributor details and explicitly private access. It selects named housing societies rather than individual houses. A “Near” label refers to the closest indexed area point within roughly 1.5 km and makes no boundary claim.
- Regional search folds spelling variants during comparison. Names and Marathi labels come from the snapshot. The [PCMC municipal history, p. 25](https://www.pcmcindia.gov.in/pdf/SARATHI_Eng.pdf#page=25) supports adding municipal context to selected named localities including Bhosari. No government coordinates, voter records or commercial map data were imported.
- [OpenCity’s PMC catalogue](https://data.opencity.in/dataset/?organization=pune-municipal-corporation) has roads and ward resources with dataset-specific terms. The [PCMC portal](https://www.pcmcindia.gov.in/e-seva.php) links to city GIS. Neither was used as a redistributable address directory. A public viewer alone does not establish reuse rights or precise entrances.

## Runtime and expansion

[The regional registry](../src/places/local.ts) selects a pack by an explicit region hint or the current viewport at search time. The same-origin request identifies a region but contains no GPS position, map center, cookies or query text. The browser checks the pinned file digest, size, schema, unique IDs and bounds before indexing normalized aliases. A sorted prefix lookup avoids scanning the entire database per keystroke. One region is retained in memory. Moving the map alone does not start searches.

Autocomplete respects the existing opt-out. Search and both Directions fields share cancellation, six displayed suggestions and the existing Geoapify path. A provider outage can leave local results available. A missing or invalid local pack leaves worldwide results available. Additional licensed regions need their own bounds, versioned file, digest, language rules, coverage notes, attribution and regression samples. Split packs before 10,000 rows or 1,500,000 UTF-8 bytes.

## Verified corrections and refresh

1. Open an approximate local result and follow the source link. Check the feature and its history. For missing places, use [OpenStreetMap Notes](https://wiki.openstreetmap.org/wiki/Notes) at the correct location. For a broader area such as Bhosari, leave the parent unchanged. A public note must omit private details. Use first-hand observations or compatible licensed sources. Never copy Google Maps.
2. Wait for verification and a mapped change. Notes and direct user submissions never update SkillMap automatically. A reviewer should check the public object ID, feature type, spelling, geometry, attribution and evidence. Reject questionable edits. The app does not run a separate hosted moderation service.
3. Retrieve fresh same-day snapshots from Overpass, observing its usage policy. Keep raw responses outside Git. Run one query at a time from the repository root during an intentional refresh.

```sh
set -e
mkdir -p .private/local-places
for name in areas sites streets
do
  curl --fail --compressed --max-time 125 \
    --user-agent 'SkillMap/0.1 (https://github.com/prasadcshinde1912/Skill-Maps; offline OSM index)' \
    --data-urlencode "data@scripts/places/$name.ql" \
    https://overpass-api.de/api/interpreter -o ".private/local-places/$name.json"
done
release=.private/local-places/candidate.json
python3 scripts/places/import.py .private/local-places "$release"
python3 scripts/places/import.py .private/local-places "$release" --verify
openssl dgst -sha256 -binary "$release" | openssl base64 -A
```

4. Compare the candidate with the previous release. The verifier rebuilds every row from the supplied snapshots. It detects manual edits but cannot validate the truth of an upstream map contribution. Independently review changed records and test the correction, including nearby namesakes and conflicting qualifiers. After review, give the file a new dated path in public/places, update the registry and SHA-256 pin, update the attribution and add a regression case to tests/local-places.mjs. Release through normal review. No edits to a live index, accounts or routing data are needed.
