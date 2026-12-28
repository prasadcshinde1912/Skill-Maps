import { z } from "zod";
import { metres } from "./guidance.ts";
import type { Point } from "./config";
import type { Category, NearbyPlace } from "./nearbyOptions";

export const providerCategories: Record<Category, string> = {
  Colleges: "education.college",
  Libraries: "education.library",
  Cafés: "catering.cafe",
  Restaurants: "catering.restaurant",
  Hospitals: "healthcare.hospital",
  Pharmacies: "healthcare.pharmacy",
  Parks: "leisure.park",
  Shops: "commercial",
  Transit: "public_transport",
  ATMs: "service.financial.atm",
};

const collection = z.object({ type: z.literal("FeatureCollection"), features: z.array(z.unknown()).max(20) });
const label = z
  .string()
  .trim()
  .max(600)
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]*$/u);
const feature = z.object({
  type: z.literal("Feature"),
  geometry: z.object({
    type: z.literal("Point"),
    coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-85.051129).max(85.051129)]),
  }),
  properties: z.object({
    name: label.min(1),
    formatted: label.nullish(),
    address_line2: label.nullish(),
    place_id: label.nullish(),
    categories: z.array(z.string().max(160)).max(100),
  }),
});

// Use the same point for the radius check, distance, map pin and actions.
// Missing names cannot be inferred from a category or a street address.
export function nearbyResults(data: unknown, center: Point, radius: number, category: Category) {
  const expected = providerCategories[category];
  const results: NearbyPlace[] = [];
  const ids = new Set<string>();
  for (const raw of collection.parse(data).features) {
    const parsed = feature.safeParse(raw);
    if (!parsed.success) continue;
    const {
      properties: p,
      geometry: { coordinates: point },
    } = parsed.data;
    if (!p.categories.some((c) => c === expected || c.startsWith(expected + "."))) continue;
    const distance = metres(center, point);
    if (distance > radius || (p.place_id && ids.has(p.place_id))) continue;
    if (results.some((r) => r.name.toLowerCase() === p.name.toLowerCase() && metres(r.point, point) < 10))
      continue;
    if (p.place_id) ids.add(p.place_id);
    const full = p.formatted || "";
    const address = full.startsWith(p.name + ", ")
      ? full.slice(p.name.length + 2)
      : full === p.name || !full
        ? p.address_line2 || ""
        : full;
    results.push({ name: p.name, point, address, distance: Math.round(distance) });
  }
  return results.sort((a, b) => a.distance - b.distance);
}
