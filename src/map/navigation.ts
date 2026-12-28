import { candidates, rankPlaces, shorterQuery } from "./relevance.ts";
import { z } from "zod";
import type { Point } from "./config";
import type { openBudget } from "./budget";

export type Place = { name: string; address: string; point: Point; approximate?: boolean };
export type Mode = "drive" | "walk" | "bicycle";
export type Route = {
  distance: number;
  time: number;
  geometry: { type: "MultiLineString"; coordinates: Point[][] };
};

const point = z.tuple([z.number().min(-180).max(180), z.number().min(-85.051129).max(85.051129)]);
const input = z.union([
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
  }),
]);
const routes = z.object({
  features: z
    .array(
      z.object({
        properties: z.object({
          distance: z.number().positive(),
          time: z.number().positive(),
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

async function readJson(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) throw Error();
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let data = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return JSON.parse(data + decoder.decode());
    limit -= value.length;
    if (limit < 0) {
      void reader.cancel();
      throw Error();
    }
    data += decoder.decode(value, { stream: true });
  }
}
function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}
type Reserve = ReturnType<typeof openBudget>["reserve"];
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
  const url = new URL("https://api.geoapify.com/v1/" + (routing ? "routing" : "geocode/" + query.action));
  if (routing) {
    const waypoint = ([lng, lat]: Point) => lat + "," + lng;
    if (waypoint(query.from) === waypoint(query.to)) return reply({}, 400);
    url.search = new URLSearchParams({
      mode: query.mode,
      waypoints: [query.from, query.to].map(waypoint).join("|"),
      units: "metric",
      format: "geojson",
    }).toString();
  } else {
    url.search = new URLSearchParams({
      text: query.text,
      limit: "6",
      format: "json",
      bias: "proximity:73.8567,18.5204|countrycode:in",
    }).toString();
  }
  if (!key?.trim()) return reply({ error: "unconfigured" }, 503);
  url.searchParams.set("apiKey", key.trim());
  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(10000)]);
    async function lookup() {
      signal.throwIfAborted();
      const settle = reserve(routing);
      if (!settle) return reply({}, 429);
      const response = await transport(new URL(url), { signal, cache: "no-store", redirect: "error" });
      if (!response.ok) {
        await response.body?.cancel();
        return reply({}, response.status === 429 ? 429 : 502);
      }
      const data = await readJson(response.body, routing ? 4000000 : 100000);
      return { data, settle };
    }
    const first = await lookup();
    if (first instanceof Response) return first;
    const { data, settle } = first;
    if (!routing) {
      const results = rankPlaces(candidates(data), query.text, query.action === "autocomplete");
      if (results.length || query.action === "autocomplete") return reply({ results });
      const shorter = shorterQuery(query.text);
      if (!shorter) return reply({ results });
      url.searchParams.set("text", shorter);
      const second = await lookup();
      if (second instanceof Response) return second;
      return reply({ results: rankPlaces(candidates(second.data), query.text, false, true) });
    }
    const feature = routes.parse(data).features[0];
    if (!feature) return reply({ error: "missing" }, 404);
    const { distance, time, mode } = feature.properties;
    if (mode !== query.mode) return reply({}, 502);
    settle(distance);
    return reply({ distance, time, geometry: feature.geometry } satisfies Route);
  } catch {
    return reply({}, 502);
  }
}
