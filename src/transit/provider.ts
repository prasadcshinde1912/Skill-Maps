import type { Point } from "../map/config";
import type { Feed, Leg } from "./planner";
export type Network = "bus" | "metro" | "train" | "tram" | "ferry";
export type SmartMode = Network | "auto" | "compare";
export type Bounds = readonly [west: number, south: number, east: number, north: number];
export interface ScheduleSource {
  mode: Network;
  distribution: "public" | "local-test";
  file: string;
  version: string;
  license: string;
  origin: string;
  catalog?: string;
  start: string;
  end: string;
}
export interface RealtimeSource {
  kind: "trip-updates" | "alerts" | "vehicles";
  url: string;
  license: string;
  reference: string;
  // Discovery only. Availability of an endpoint is not an arrival prediction.
  status: "catalog-only";
}
export interface TransitProvider {
  id: string;
  label: string;
  bounds: Bounds;
  timeZone: string;
  currency: string;
  locale: string;
  type: "community" | "operator";
  coverage: string;
  credit: string;
  creditUrl: string;
  schedules: ScheduleSource[];
  realtime: RealtimeSource[];
  railway?: string;
  walkRadius: (mode: Network) => number;
  transferRadius: number;
  fare: (feed: Feed, a: Leg, b?: Leg) => number | null;
  taxi?: {
    label: string;
    bounds: Bounds;
    estimate: (meters: number, localSeconds: number) => number | null;
    terms: (localSeconds: number) => string;
  };
}
export function contains([west, south, east, north]: Bounds, [x, y]: Point) {
  return y >= south && y <= north && (west <= east ? x >= west && x <= east : x >= west || x <= east);
}
export function regionTime(region: TransitProvider, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: region.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return fields.year + "-" + fields.month + "-" + fields.day + "T" + fields.hour + ":" + fields.minute;
}
export function money(region: TransitProvider, amount: number | null) {
  if (amount === null) return "Fare unavailable";
  return (
    "~" +
    new Intl.NumberFormat(region.locale, {
      style: "currency",
      currency: region.currency,
      minimumFractionDigits: Number.isInteger(amount) ? 0 : undefined,
    }).format(amount)
  );
}
