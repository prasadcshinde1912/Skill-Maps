import type { Point } from "../map/config";
import type { Mode, Optimization, Route } from "../map/navigation";
import { metres } from "../map/guidance.ts";

export type Way = {
  id: number;
  name: string | null;
  edited: string;
  highway: string;
  surface: string | null;
  smoothness: string | null;
  line: Point[];
};
export type Extract = { snapshot: string; ways: Way[] };
export type Candidate = { route: Route; optimization?: Optimization };
type Edge = { a: Point; b: Point; way: Way };
type Match = { way: Way; start: number; length: number };
const ratings = new Map(
  ["excellent", "good", "intermediate", "bad", "very_bad", "horrible", "very_horrible", "impassable"].map(
    (tag, i) => [tag, i],
  ),
);
const cell = (n: number) => Math.floor(n * 1000);
const key = (x: number, y: number) => x * 200000 + y;

// Local, non-antimeridian extracts. Index once per comparison, never per GPS update.
export function indexWays(extract: Extract) {
  const grid = new Map<number, Edge[]>();
  for (const way of extract.ways) {
    for (let i = 1; i < way.line.length; i++) {
      const a = way.line[i - 1],
        b = way.line[i];
      const x = cell(a[0]),
        y = cell(a[1]),
        xx = cell(b[0]),
        yy = cell(b[1]);
      if (Math.abs(x - xx) + Math.abs(y - yy) > 100) continue;
      const edge = { a, b, way };
      for (let j = Math.min(x, xx) - 1; j <= Math.max(x, xx) + 1; j++)
        for (let k = Math.min(y, yy) - 1; k <= Math.max(y, yy) + 1; k++) {
          const id = key(j, k);
          if (!grid.has(id)) grid.set(id, []);
          grid.get(id)!.push(edge);
        }
    }
  }
  return grid;
}

function nearest(
  grid: ReturnType<typeof indexWays>,
  x: number,
  y: number,
  dx: number,
  dy: number,
  mode: Mode,
) {
  const edges = grid.get(key(cell(x), cell(y)));
  if (!edges) return;
  const scale = 111195 * Math.cos((y * Math.PI) / 180);
  const vx = dx * scale,
    vy = dy * 111195;
  let closest = Infinity,
    runnerUp = Infinity,
    best: Way | undefined;
  for (const { a, b, way } of edges) {
    const ax = (a[0] - x) * scale,
      ay = (a[1] - y) * 111195;
    const ux = (b[0] - a[0]) * scale,
      uy = (b[1] - a[1]) * 111195;
    const norm = ux * ux + uy * uy;
    if (!norm || Math.abs(ux * vx + uy * vy) < 0.96 * Math.sqrt(norm * (vx * vx + vy * vy))) continue;
    const t = Math.max(0, Math.min(1, -(ax * ux + ay * uy) / norm));
    const gap = Math.hypot(ax + t * ux, ay + t * uy);
    if (gap < closest) {
      if (best !== way) runnerUp = closest;
      closest = gap;
      best = way;
    } else if (way !== best) runnerUp = Math.min(runnerUp, gap);
  }
  // Skip crossings and uncertain parallel carriageways. No inference from pavement material.
  if (!best || closest > 5) return;
  if (runnerUp - closest < 2) return "ambiguous" as const;
  if (mode === "drive" && ["footway", "path", "cycleway", "pedestrian"].includes(best.highway)) return;
  if (mode === "bicycle" && best.highway === "footway") return;
  return best;
}

export function assess(route: Route, mode: Mode, grid: ReturnType<typeof indexWays>) {
  const line = route.geometry.coordinates[0];
  const matches = new Map<number, Match>();
  let total = 0,
    surface = 0,
    known = 0,
    matched = 0,
    ambiguous = 0,
    penalty = 0;
  // Bound work by actual geometry, not just the reported provider distance.
  const geometryLength = line.slice(1).reduce((sum, point, i) => sum + metres(line[i], point), 0);
  const limited = route.distance > 100000 || geometryLength > 100000;
  if (!limited && grid.size)
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i],
        length = metres(a, b);
      if (!length) continue;
      // Longitude wrap is not covered by regional road extracts. Keep it
      // in the coverage denominator without sampling the wrong hemisphere.
      if (Math.abs(a[0] - b[0]) > 180) {
        total += length;
        continue;
      }
      const count = Math.ceil(length / 10),
        size = length / count;
      for (let j = 0; j < count; j++) {
        const fraction = (j + 0.5) / count;
        const dx = b[0] - a[0],
          dy = b[1] - a[1];
        const way = nearest(grid, a[0] + dx * fraction, a[1] + dy * fraction, dx, dy, mode);
        if (!way) continue;
        if (way === "ambiguous") {
          ambiguous += size;
          continue;
        }
        matched += size;
        const found = matches.get(way.id);
        if (found) found.length += size;
        else matches.set(way.id, { way, start: total + j * size, length: size });
        if (way.surface) surface += size;
        const rating = ratings.get(way.smoothness ?? "");
        if (rating !== undefined) {
          known += size;
          penalty += rating * size;
        }
      }
      total += length;
    }
  // Stabilize thresholds and ties against floating point noise from short samples.
  const fraction = (length: number) => (total ? Math.min(1, Math.round((length / total) * 1e8) / 1e8) : 0);
  const coverage = fraction(known);
  return {
    coverage,
    matched: fraction(matched),
    ambiguous: fraction(ambiguous),
    ratedMetres: known,
    surface: fraction(surface),
    limited,
    score: known >= 50 && coverage >= 0.35 ? Math.round((penalty / known) * 1e6) / 1e6 : null,
    matches: [...matches.values()],
  };
}
// Use observed labels only, never invent a condition from a material or an average.
export function distribution(matches: Match[], field: "surface" | "smoothness") {
  const lengths = new Map<string, number>();
  for (const { way, length } of matches) {
    const label = way[field];
    if (label && (field === "surface" || ratings.has(label)))
      lengths.set(label, (lengths.get(label) ?? 0) + length);
  }
  return [...lengths]
    .sort((a, b) => b[1] - a[1])
    .map(([tag, length]) => ({ tag: tag.replaceAll("_", " "), length }));
}
export type Quality = ReturnType<typeof assess>;
export type Option = Candidate & { quality: Quality };
// Only actual smoothness evidence determines confidence. A material-only
// segment's edit date says nothing about the condition of a rated segment.
export function evidenceConfidence(q: Quality, loadedAt: number, snapshot: string) {
  if (!q.coverage) return "unknown";
  const cutoff = new Date(loadedAt - 365 * 86400000).toISOString().slice(0, 10);
  return q.coverage >= 0.75 &&
    q.score !== null &&
    snapshot >= cutoff &&
    q.matches.filter(({ way }) => ratings.has(way.smoothness ?? "")).every(({ way }) => way.edited >= cutoff)
    ? "moderate"
    : "low";
}

export function choices(options: Option[]) {
  const ordered = [...options].sort((a, b) => a.route.time - b.route.time);
  const fastest = ordered[0];
  const coverage = ordered.map((o) => o.quality.coverage);
  if (
    ordered.length < 2 ||
    ordered.some((o) => o.quality.score === null) ||
    Math.max(...coverage) - Math.min(...coverage) > 0.2 + Number.EPSILON
  )
    return { fastest };
  function lowest(weight: number) {
    const cost = (o: Option) => o.quality.score! + weight * (o.route.time / fastest.route.time - 1);
    return ordered.reduce((best, o) => (cost(o) < cost(best) - 1e-9 ? o : best));
  }
  return { fastest, smoothest: lowest(0), balanced: lowest(10) };
}

export function samePath(a: Route, b: Route) {
  const first = a.geometry.coordinates[0],
    second = b.geometry.coordinates[0];
  return (
    first.length === second.length && first.every(([x, y], i) => x === second[i][0] && y === second[i][1])
  );
}
