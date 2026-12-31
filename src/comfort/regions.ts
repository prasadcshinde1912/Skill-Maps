import { readJson } from "../security/body.ts";
import type { Extract } from "./quality";
import type { Route } from "../map/navigation";

// Register each licensed regional snapshot separately. The route stays on the device.
const regions = [
  { name: "Pune", bounds: [73.69, 18.39, 74.03, 18.72], file: "pune-20261230.json", date: "2026-12-30" },
];

export function regionFor(route: Route) {
  return regions.find(({ bounds: [west, south, east, north] }) =>
    route.geometry.coordinates[0].some(([x, y]) => x >= west && x <= east && y >= south && y <= north),
  );
}

export function checkedExtract(data: unknown, date: string): Extract {
  const extract = data as Extract;
  if (
    typeof extract?.snapshot !== "string" ||
    extract.snapshot.slice(0, 10) !== date ||
    !Array.isArray(extract.ways) ||
    !extract.ways.length ||
    extract.ways.length > 3000
  )
    throw Error("Invalid extract");
  const ids = new Set<number>();
  let points = 0;
  for (const way of extract.ways) {
    if (
      !Number.isSafeInteger(way.id) ||
      way.id <= 0 ||
      ids.has(way.id) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(way.edited) ||
      !Number.isFinite(Date.parse(way.edited)) ||
      way.edited > date ||
      typeof way.highway !== "string" ||
      ![way.name, way.smoothness, way.surface].every(
        (v) => v === null || (typeof v === "string" && v.length <= 180),
      ) ||
      !Array.isArray(way.line) ||
      way.line.length < 2
    )
      throw Error("Invalid road");
    ids.add(way.id);
    points += way.line.length;
    if (
      points > 20000 ||
      !way.line.every(
        (p) =>
          Array.isArray(p) &&
          p.length === 2 &&
          p.every(Number.isFinite) &&
          Math.abs(p[0]) <= 180 &&
          Math.abs(p[1]) <= 85.051129,
      )
    )
      throw Error("Invalid geometry");
  }
  return extract;
}

export async function load(region: (typeof regions)[number], signal: AbortSignal) {
  const response = await fetch("/comfort/" + region.file, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok) throw Error();
  const extract = checkedExtract(await readJson(response.body, 1_000_000, 6000), region.date);
  return { extract, loadedAt: Date.now() };
}
