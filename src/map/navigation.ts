import { categories, radii } from "./nearbyOptions.ts";
import { nearbyResults, providerCategories } from "./places.ts";
import { addressPlan, numberedStreet } from "./address.ts";
import { digipinInput } from "./digipin.ts";
import { candidates, candidateLimit, rankPlaces, shorterQuery } from "./relevance.ts";
import { metres, type Step } from "./guidance.ts";
import { z } from "zod";
import { readJson } from "../security/body.ts";
import type { Point } from "./config";
import type { Reserve } from "./admission.ts";
import { maxRouteMeters } from "./ledger.ts";

export type Place = {
  name: string;
  address: string;
  point: Point;
  approximate?: boolean;
  precision?: "area" | "address" | "nearby" | "digipin";
};
export type Mode = "drive" | "walk" | "bicycle";
export type Optimization = "short" | "less_maneuvers";
export type Route = {
  steps?: Step[];
  distance: number;
  time: number;
  geometry: { type: "MultiLineString"; coordinates: Point[][] };
};

const point = z.tuple([z.number().min(-180).max(180), z.number().min(-85.051129).max(85.051129)]);
const input = z.union([
  z.strictObject({
    action: z.literal("nearby"),
    center: point,
    radius: z.literal(radii),
    category: z.enum(categories),
  }),
  z.strictObject({
    action: z.enum(["search", "autocomplete"]),
    text: z
      .string()
      .trim()
      .min(3)
      .max(160)
      .regex(/^[^\p{Cc}]+$/u),
  }),
  z.strictObject({
    action: z.literal("route"),
    from: point,
    to: point,
    mode: z.enum(["drive", "walk", "bicycle"]),
    optimization: z.enum(["short", "less_maneuvers"]).optional(),
  }),
]);
const distance = z.number().positive().max(maxRouteMeters);
const duration = z.number().positive().max(31536000);
const leg = z.object({
  distance,
  time: duration,
  steps: z
    .array(
      z.object({
        distance: z.number().nonnegative().max(maxRouteMeters),
        time: z.number().nonnegative().max(31536000),
        from_index: z.int().nonnegative(),
        to_index: z.int().nonnegative(),
        instruction: z.object({
          text: z
            .string()
            .trim()
            .min(1)
            .max(1500)
            .regex(/^[^\p{Cc}]+$/u),
          type: z.string().max(80).optional(),
        }),
      }),
    )
    .min(1)
    .max(4000),
});
function validSteps(steps: Step[], line: Point[], total: number, seconds: number) {
  let cursor = 0,
    meters = 0,
    time = 0;
  for (const [i, step] of steps.entries()) {
    if (step.from_index !== cursor || step.to_index < cursor || step.to_index >= line.length) return false;
    if (step.to_index === cursor && (i !== steps.length - 1 || step.distance !== 0 || step.time !== 0))
      return false;
    cursor = step.to_index;
    meters += step.distance;
    time += step.time;
  }
  return (
    cursor === line.length - 1 &&
    Math.abs(meters - total) <= Math.max(3, total * 0.03) &&
    Math.abs(time - seconds) <= Math.max(5, seconds * 0.05)
  );
}
const routes = z.object({
  features: z
    .array(
      z.object({
        properties: z.object({
          distance,
          time: duration,
          legs: z.array(leg).length(1).optional(),
          distance_units: z.literal("meters").optional(),
          mode: z.string(),
        }),
        geometry: z.object({
          type: z.literal("MultiLineString"),
          coordinates: z.array(z.array(point).min(2).max(50000)).length(1),
        }),
      }),
    )
    .max(1),
});

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}
export async function navigate(req: Request, key: string | undefined, reserve: Reserve, transport = fetch) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (
    !host ||
    !origin ||
    origin !== new URL(req.url).protocol + "//" + host ||
    (req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin"
  )
    return reply({}, 403);
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({}, 415);
  const parsed = input.safeParse(await readJson(req.body, 2048).catch(() => null));
  if (!parsed.success) return reply({}, 400);
  const query = parsed.data;
  const routing = query.action === "route";
  const plan = "text" in query ? addressPlan(query.text) : null;

  const path =
    query.action === "nearby" ? "v2/places" : routing ? "v1/routing" : "v1/geocode/" + query.action;
  const url = new URL(path, "https://api.geoapify.com/");
  if (query.action === "nearby") {
    const coords = query.center.join(",");
    url.search = new URLSearchParams({
      categories: providerCategories[query.category],
      filter: "circle:" + coords + "," + query.radius,
      bias: "proximity:" + coords,
      limit: "20",
      lang: "en",
    }).toString();
  } else if (routing) {
    if (query.optimization === "less_maneuvers" && query.mode !== "drive") return reply({}, 400);
    const waypoint = ([lng, lat]: Point) => lat + "," + lng;
    if (waypoint(query.from) === waypoint(query.to)) return reply({}, 400);
    url.search = new URLSearchParams({
      mode: query.mode,
      ...(query.optimization && { type: query.optimization }),
      waypoints: [query.from, query.to].map(waypoint).join("|"),
      units: "metric",
      details: "instruction_details",
      lang: "en",
      format: "geojson",
    }).toString();
  } else {
    url.search = new URLSearchParams({
      limit: String(candidateLimit(query.action === "autocomplete")),
      format: "json",
      // Neither the hosting server country nor the founder’s city should bias worldwide search.
      bias: "countrycode:none",
    }).toString();
  }
  if ("text" in query && digipinInput(query.text)) return reply({}, 400);
  if (!key?.trim()) return reply({ error: "unconfigured" }, 503);
  url.searchParams.set("apiKey", key.trim());
  try {
    // Leave time for a cold quota connection without removing the upstream
    // deadline. Aborts still prevent dispatch after a delayed reservation.
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(15000)]);
    async function lookup() {
      if (plan?.pin && url.searchParams.get("text") === plan.pin) {
        url.searchParams.set("type", "postcode");
        url.searchParams.set("filter", "countrycode:in");
      }
      signal.throwIfAborted();
      let settle;
      try {
        settle = await reserve(routing);
        if (settle === null) return reply({}, 429);
        if (typeof settle !== "function") return reply({}, 503);
      } catch {
        return reply({}, 503);
      }
      signal.throwIfAborted();
      const providerSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
      const response = await transport(new URL(url), { signal: providerSignal, cache: "no-store", redirect: "error" });
      if (!response.ok) {
        await response.body?.cancel();
        return reply({}, response.status === 429 ? 429 : 502);
      }
      const data = await readJson(
        response.body,
        routing ? 4000000 : query.action === "nearby" ? 500000 : 100000,
      );
      signal.throwIfAborted();
      return { data, settle };
    }
    if (query.action === "nearby") {
      const result = await lookup();
      if (result instanceof Response) return result;
      return reply({ results: nearbyResults(result.data, query.center, query.radius, query.category) });
    }
    if (!routing) {
      if (!plan?.text || plan.text.length > 240 || /^0\d{5}$/.test(plan.text)) return reply({}, 400);
      const auto = query.action === "autocomplete";
      const shorter = plan.detailed ? undefined : shorterQuery(plan.text);
      const retries = plan.detailed ? plan.broader : shorter ? [shorter] : [];
      for (const text of [plan.text, ...(auto ? [] : retries)]) {
        url.searchParams.set("text", auto ? numberedStreet(text) : text);
        const attempt = await lookup();
        if (attempt instanceof Response) return attempt;
        const results = rankPlaces(
          candidates(attempt.data, auto),
          plan.detailed ? text : plan.text,
          auto,
          text !== plan.text,
          plan,
        );
        if (results.length) return reply({ results });
      }
      return reply({ results: [] });
    }

    const first = await lookup();
    if (first instanceof Response) return first;
    const { data, settle } = first;
    const feature = routes.parse(data).features[0];
    if (!feature) return reply({ error: "missing" }, 404);
    const { distance, time, mode } = feature.properties;
    if (mode !== query.mode) return reply({}, 502);
    const line = feature.geometry.coordinates[0];
    const legData = feature.properties.legs?.[0];
    let length = 0;
    for (let i = 1; i < line.length; i++) length += metres(line[i - 1], line[i]);
    if (!length || length > distance * 1.5 + 20 || length < distance * 0.5 - 20) return reply({}, 502);
    if (
      legData &&
      (Math.abs(legData.distance - distance) > 2 ||
        Math.abs(legData.time - time) > 2 ||
        !validSteps(legData.steps, line, distance, time))
    )
      return reply({}, 502);
    try {
      await settle(distance);
    } catch {
      return reply({}, 503);
    }
    return reply({ distance, time, geometry: feature.geometry, steps: legData?.steps } satisfies Route);
  } catch {
    return reply({}, 502);
  }
}
