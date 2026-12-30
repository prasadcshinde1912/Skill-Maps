import { z } from "zod";
import { metres } from "../map/guidance.ts";
import { radii } from "../map/nearbyOptions.ts";

// Public directory subset. Consent and venues are separate fields,
// never inferred from offers_offline or from an expert's profile text.
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^<>\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u);
const point = z.tuple([z.number().min(-180).max(180), z.number().min(-85.051129).max(85.051129)]);
export const query = z.strictObject({
  skill: text(80).regex(/[\p{L}\p{N}]/u),
  radius: z.literal(radii),
  center: point.transform(([x, y]): [number, number] => [Number(x.toFixed(3)), Number(y.toFixed(3))]),
});
export type Query = z.infer<typeof query>;
const venue = z.strictObject({
  id: z.uuid(),
  name: text(120),
  kind: z.enum(["campus", "library", "coworking"]),
  verified_public: z.boolean(),
  point,
});
const listing = z.strictObject({
  expert_id: z.uuid(),
  display_name: text(60).regex(/^[\p{L}\p{M} .’'-]+$/u),
  profile_url: z.string().max(512),
  distance_m: z.number().int().min(0).max(5000),
  subject_names: z.array(text(80)).min(1).max(32),
  offers_offline: z.boolean(),
  venue_id: z.uuid(),
  discovery_opt_in: z.boolean(),
});
const projection = z.strictObject({
  venues: z.array(venue).max(20),
  listings: z.array(listing).max(20),
});
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

export function profileLink(origin: string, id: string) {
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin || !z.uuid().safeParse(id).success)
    throw Error("Invalid profile");
  return origin + "/expert/" + id;
}

export function discover(payload: unknown, search: Query, origin: string) {
  const { venues, listings } = projection.parse(payload);
  const approved = new Map(venues.map((v) => [v.id, v]));
  if (approved.size !== venues.length) throw Error("Ambiguous venue");
  const seen = new Set<string>();
  const results = [];
  for (const row of listings) {
    const v = approved.get(row.venue_id);
    const key = row.expert_id + "/" + row.venue_id;
    if (seen.has(key)) throw Error("Ambiguous listing");
    seen.add(key);
    if (!row.discovery_opt_in || !row.offers_offline || !v?.verified_public) continue;
    if (!row.subject_names.some((s) => normalize(s).includes(normalize(search.skill)))) continue;
    const distance = metres(search.center, v.point);
    if (distance > search.radius) continue;
    const profile = profileLink(origin, row.expert_id);
    if (row.profile_url !== profile || row.distance_m !== Math.round(distance / 100) * 100)
      throw Error("Inconsistent directory result");
    results.push({
      name: row.display_name,
      headline: row.subject_names.slice(0, 3).join(" · "),
      subjects: row.subject_names,
      profile,
      venue: v.name,
      point: v.point,
      kind: v.kind,
      distance: Math.round(distance),
    });
  }
  return results.sort((a, b) => a.distance - b.distance);
}
export type Expert = ReturnType<typeof discover>[number];
