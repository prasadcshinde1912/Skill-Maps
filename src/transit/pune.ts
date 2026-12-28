import type { Feed, Leg, Pattern } from "./planner";
import type { TransitProvider } from "./provider";
const day = 86400;
export const version = "47d5d2016c6eb4da7d4f06d26ca33eb87343c559";
export const isNight = (when: number) => when % day < 5 * 3600;
export function autoFare(distance: number, when: number) {
  if (!Number.isFinite(distance) || distance <= 0 || when < Date.parse("2026-09-01T00:00Z") / 1000)
    return null;
  return Math.round(Math.max(30, (20 * distance) / 1000) * (isNight(when) ? 1.25 : 1));
}
export function busFare(distance: number | null) {
  return distance && distance > 0 && distance <= 20000 ? Math.ceil(distance / 5000) * 10 : null;
}
function fare(feed: Feed, a: Leg, b?: Leg) {
  if (feed.mode === "bus") {
    const x = busFare(a.length),
      y = b ? busFare(b.length) : 0;
    return x === null || y === null ? null : x + y;
  }
  function zone(p: Pattern, i: number) {
    return feed.stations[p.stops[i]][2];
  }
  function price(first: Leg, last: Leg) {
    return feed.fares[zone(first.pattern, first.board) + "|" + zone(last.pattern, last.exit)] ?? null;
  }
  if (!b || a.pattern.agency === b.pattern.agency) return price(a, b ?? a);
  const x = price(a, a),
    y = price(b, b);
  return x === null || y === null ? null : x + y;
}

const origin = "https://github.com/reclaimchennai/India_GTFS/blob/" + version + "/maharashtra/pune/";
export const pune: TransitProvider = {
  id: "in-pune",
  label: "Pune beta",
  bounds: [73.39, 18.08, 74.48, 18.92],
  timeZone: "Asia/Kolkata",
  currency: "INR",
  locale: "en-IN",
  type: "community",
  credit: "Pune auto tariff sources",
  creditUrl: "/transit/NOTICE.txt",
  coverage: "Auto estimates only. Bus and Metro schedules are unavailable pending redistribution review.",
  railway: "https://www.indianrail.gov.in/enquiry/SCHEDULE/TrainSchedule.html?locale=enindian",
  schedules: [
    {
      mode: "bus",
      distribution: "local-test",
      file: "bus-47d5d201.json",
      version,
      origin: origin + "bus.zip",
      license: "MIT-0",
      catalog: "mdb-3137",
      start: "2026-11-14",
      end: "2027-05-13",
    },
    {
      mode: "metro",
      distribution: "local-test",
      file: "metro-47d5d201.json",
      version,
      origin: origin + "metro.zip",
      license: "ODbL-1.0",
      start: "2026-12-07",
      end: "2027-12-07",
    },
  ],
  realtime: [],
  walkRadius: (mode) => (mode === "metro" ? 1400 : 900),
  transferRadius: 150,
  fare,
  taxi: {
    label: "Auto Rickshaw",
    bounds: [73.68, 18.39, 74.02, 18.72],
    estimate: autoFare,
    terms: (when) =>
      "Pune meter estimate · ₹30 first 1.5 km, then ₹20/km. " +
      (isNight(when) ? "Includes 25% night surcharge." : "Night +25% from 00:00 to 05:00 local time.") +
      " Excludes waiting and extras.",
  },
};
