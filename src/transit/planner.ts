import { metres } from "../map/guidance.ts";
import type { Point } from "../map/config";

import type { Network, TransitProvider } from "./provider";
type Station = [name: string, point: Point, zone: string];
export type Pattern = {
  arrivals?: number[];
  boardable?: boolean[];
  alightable?: boolean[];
  line: string;
  agency: string;
  stops: number[];
  offsets: number[];
  metres: number[];
  services: Record<string, number[][]>;
};
export type Feed = {
  version: string;
  mode: Network;
  start: string;
  end: string;
  stations: Station[];
  patterns: Pattern[];
  fares: Record<string, number>;
  transfers: Record<string, number>;
};
type Departure = { time: number; days: string; gap: number };
export type Leg = {
  pattern: Pattern;
  board: number;
  exit: number;
  walk: number;
  depart: Departure;
  arrival: number;
  length: number | null;
};
export type Journey = {
  mode: Network | "auto";
  legs: Leg[];
  finish: number;
  seconds: number;
  fare: number | null;
  feed?: Feed;
};
export const day = 86400;
// Local timetable wall seconds, independent of the device timezone.
export const walking = (m: number) => Math.ceil(m / 1.2);
type Run = { start: number; end: number; gap: number; days: string };
function timetable(pattern: Pattern, dates: number[], first: number) {
  const exact: Run[] = [],
    windows: Run[] = [];
  for (const [days, starts] of Object.entries(pattern.services)) {
    for (const date of dates) {
      const index = days.startsWith("#") ? 1 + (date - first) / day : new Date(date * 1000).getUTCDay();
      if (days[index] !== "1") continue;
      for (const [start, end, gap] of starts)
        (gap ? windows : exact).push({
          start: date + start,
          end: date + (end ?? start),
          gap: gap || 0,
          days,
        });
    }
  }
  const byStart = (a: Run, b: Run) => a.start - b.start;
  return { exact: exact.sort(byStart), windows: windows.sort(byStart) };
}
type Timetable = ReturnType<typeof timetable>;
function nextRide({ exact, windows }: Timetable, offset: number, ready: number) {
  const threshold = ready - offset;
  // Only exact departures have a monotonic start and end ordering.
  let lo = 0,
    hi = exact.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (exact[mid].start < threshold) lo = mid + 1;
    else hi = mid;
  }
  let best = exact[lo];
  let time = best?.start ?? Infinity;
  for (const run of windows) {
    if (run.start >= time) break;
    // GTFS exact_times=0: half-headway estimate, exclusive end.
    const candidate = Math.max(run.start, threshold) + run.gap / 2;
    if (candidate >= run.end || candidate >= time) continue;
    time = candidate;
    best = run;
  }
  if (best) return { time: time + offset, days: best.days, gap: best.gap };
}
function leg(pattern: Pattern, board: number, exit: number, walk: number, depart: Departure): Leg {
  const duration = (pattern.arrivals ?? pattern.offsets)[exit] - pattern.offsets[board];
  return {
    pattern,
    board,
    exit,
    walk,
    depart,
    arrival: depart.time + duration,
    length: pattern.metres.length ? pattern.metres[exit] - pattern.metres[board] : null,
  };
}

// One spatial index per loaded feed. Weak keys release indexes on cache eviction.
const indexes = new WeakMap<Feed, Map<number, number[]>>();
const cell = (v: number) => Math.floor(v * 100);
function* adjacent(feed: Feed, [x, y]: Point, radius: number) {
  let grid = indexes.get(feed);
  if (!grid) {
    grid = new Map();
    feed.stations.forEach(([, point], i) => {
      const key = cell(point[0]) * 20000 + cell(point[1]);
      if (!grid!.has(key)) grid!.set(key, []);
      grid!.get(key)!.push(i);
    });
    indexes.set(feed, grid);
  }
  const dy = radius / 110000,
    dx = dy / Math.cos(((Math.abs(y) + dy) * Math.PI) / 180);
  for (let i = cell(x - dx); i <= cell(x + dx); i++) {
    const lon = ((i + 54000) % 36000) - 18000;
    for (let j = cell(y - dy); j <= cell(y + dy); j++) yield* grid.get(lon * 20000 + j) ?? [];
  }
}
function nearby(feed: Feed, p: Point, radius: number) {
  const distances = new Float64Array(feed.stations.length).fill(Infinity);
  for (const i of adjacent(feed, p, radius)) distances[i] = metres(p, feed.stations[i][1]);
  return distances;
}
export function planTransit(region: TransitProvider, feed: Feed, from: Point, to: Point, when: number) {
  if (!region.schedules.some((s) => s.mode === feed.mode && s.version === feed.version))
    throw Error("Unregistered schedule");
  const midnight = Math.floor(when / day) * day;
  const first = Date.parse(feed.start) / 1000,
    last = Date.parse(feed.end) / 1000;
  if (!Number.isFinite(when) || midnight < first || midnight > last) return { journeys: [], expired: true };
  const dates = [midnight - day, midnight, midnight + day].filter((d) => d >= first && d <= last);
  const radius = region.walkRadius(feed.mode);
  const access = nearby(feed, from, radius);
  const egress = nearby(feed, to, radius);
  const schedules = new Map<Pattern, Timetable>();
  function ride(p: Pattern, board: number, ready: number) {
    let schedule = schedules.get(p);
    if (!schedule) {
      schedule = timetable(p, dates, first);
      schedules.set(p, schedule);
    }
    return nextRide(schedule, p.offsets[board], ready);
  }
  const outcomes = new Map<string, Journey>();
  function offer(a: Leg, finish: number, b?: Leg) {
    const seconds = (b ?? a).arrival + walking(finish) - when;
    if (seconds <= 0 || seconds > day) return;
    const price = region.fare(feed, a, b);
    const key = a.pattern.line + "|" + (b?.pattern.line ?? "") + "|" + price;
    const current = outcomes.get(key);
    if (!current || seconds < current.seconds)
      outcomes.set(key, { mode: feed.mode, feed, seconds, finish, legs: b ? [a, b] : [a], fare: price });
  }
  // Index only the lines that can reach the destination. Each boarding
  // position points at the downstream alighting stops in walking range.
  type Target = { p: Pattern; board: number; exit: number };
  const targets = new Map<number, Target[]>();
  for (const p of feed.patterns) {
    p.stops.forEach((stop, exit) => {
      if (p.alightable?.[exit] === false || egress[stop] > radius) return;
      for (let board = 0; board < exit; board++) {
        if (p.boardable?.[board] === false) continue;
        const id = p.stops[board];
        if (!targets.has(id)) targets.set(id, []);
        targets.get(id)!.push({ p, board, exit });
      }
    });
  }
  if (!targets.size) return { journeys: [], expired: false };
  // Memoize nearby interchange links locally for this one search.
  type Link = { walk: number; buffer: number; options: Target[] };
  const links = new Map<number, Link[]>();
  function connections(stop: number) {
    const cached = links.get(stop);
    if (cached) return cached;
    const found: Link[] = [];
    for (const other of adjacent(feed, feed.stations[stop][1], region.transferRadius)) {
      const options = targets.get(other);
      if (!options) continue;
      const walk = metres(feed.stations[stop][1], feed.stations[other][1]);
      const transfer = feed.transfers[stop + "|" + other];
      if (feed.mode === "metro" ? !transfer : walk > region.transferRadius) continue;
      found.push({ walk, buffer: transfer ?? 180 + walking(walk), options });
    }
    links.set(stop, found);
    return found;
  }
  for (const p of feed.patterns) {
    p.stops.forEach((start, board) => {
      if (p.boardable?.[board] === false || access[start] > radius) return;
      const depart = ride(p, board, when + walking(access[start]) + 60);
      if (!depart) return;
      for (let i = board + 1; i < p.stops.length; i++) {
        if (p.alightable?.[i] === false) continue;
        const stop = p.stops[i];
        const a = leg(p, board, i, access[start], depart);
        if (a.arrival <= depart.time || a.arrival > when + day) continue;
        if (egress[stop] <= radius) {
          offer(a, egress[stop]);
          continue;
        }
        if (access[stop] <= radius && walking(access[stop]) + when <= a.arrival) continue;
        for (const link of connections(stop)) {
          for (const target of link.options) {
            if (target.p.line === p.line || target.p.stops[target.exit] === start) continue;
            const next = ride(target.p, target.board, a.arrival + link.buffer);
            if (!next) continue;
            const b = leg(target.p, target.board, target.exit, link.walk, next);
            if (b.arrival > next.time) offer(a, egress[target.p.stops[target.exit]], b);
          }
        }
      }
    });
  }
  return { journeys: Array.from(outcomes.values()), expired: false };
}

export function ranked(journeys: Journey[], byPrice: boolean) {
  const seen = new Set<string>();
  return [...journeys]
    .sort(
      (a, b) =>
        (byPrice ? (a.fare ?? Infinity) - (b.fare ?? Infinity) : 0) ||
        a.seconds - b.seconds ||
        a.legs.length - b.legs.length,
    )
    .filter((j) => {
      const key = j.mode + j.legs.map((l) => l.pattern.line).join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
