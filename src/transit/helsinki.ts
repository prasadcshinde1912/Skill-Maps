import type { TransitProvider, Network } from "./provider";
const version = "24dc997ef4cc195133f0a14b3c02d7bcd90a9cfe811d00f7992c2b940d2e97fa";
const modes: Network[] = ["bus", "metro", "train", "tram", "ferry"];
export const helsinki: TransitProvider = {
  id: "fi-hsl",
  label: "Helsinki · sample",
  bounds: [24.55, 60.1, 25.22, 60.33],
  timeZone: "Europe/Helsinki",
  currency: "EUR",
  locale: "en-FI",
  type: "operator",
  credit: "© HSL 26 Dec 2026 · adapted · CC BY 4.0",
  creditUrl: "https://www.hsl.fi/en/opendata",
  coverage:
    "Limited HSL sample: bus 20, Metro M2, train A, tram 4 and ferry 19 only. Adult app single fares use zones and the local travel date.",
  schedules: modes.map((mode) => ({
    mode,
    distribution: "public",
    file: "hsl-" + mode + "-24dc997e.json",
    version,
    license: "CC-BY-4.0",
    origin: "https://dev.hsl.fi/gtfs/hsl.zip",
    catalog: "mdb-865",
    start: "2026-12-25",
    end: "2027-02-22",
  })),
  realtime: [
    {
      kind: "trip-updates",
      license: "CC-BY-4.0",
      reference: "https://hsldevcom.github.io/gtfs_rt/",
      url: "https://realtime.hsl.fi/realtime/trip-updates/v2/hsl",
      status: "catalog-only",
    },
  ],
  walkRadius: (mode) => (mode === "train" || mode === "metro" ? 1200 : 750),
  transferRadius: 150,
  fare(feed, a, b) {
    if (b) return null;
    const revised = a.depart.time >= Date.UTC(2027, 0, 1) / 1000;
    const zones = new Set(a.pattern.stops.slice(a.board, a.exit + 1).map((i) => feed.stations[i][2]));
    if ([...zones].some((z) => !["A", "B", "C"].includes(z))) return null;
    return zones.has("A") && zones.has("C") ? (revised ? 4.6 : 4.5) : revised ? 3.35 : 3.3;
  },
};
