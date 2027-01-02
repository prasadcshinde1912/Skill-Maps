import { readJson } from "../security/body.ts";
import type { Point } from "../map/config";
import { metres } from "../map/guidance.ts";
import type { Place } from "../map/navigation";

type Kind = "area" | "landmark" | "street" | "society";
type Row = [string, Kind, string, string[], Point, string[]];
export type Suggestion = Place & { osm?: string; kind?: Kind; broader?: boolean };
type Hit = { place: Suggestion; score: number };

function words(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

const variants = new Map([
  ["rd", "road"], ["चौक", "chowk"], ["chauk", "chowk"],
  ["vasti", "wasti"], ["वस्ती", "wasti"], ["वसती", "wasti"],
  ["soc", "society"], ["socy", "society"], ["सोसायटी", "society"],
  ["hinjewadi", "hinjawadi"], ["hinjewady", "hinjawadi"], ["hinjavadi", "hinjawadi"],
  ["poona", "pune"], ["पुणे", "pune"], ["रस्ता", "road"], ["मार्ग", "marg"],
  ["पिंपरी", "pimpri"], ["चिंचवड", "chinchwad"],
]);

function puneKey(text: string) {
  return words(text).split(" ").map(w => variants.get(w) ?? w).join(" ")
    .replace(/\bpimpri chinchwad\b/g, "pcmc").replace(/\bco op(?:erative)?\b/g, "cooperative")
    .replace(/\b(?:cooperative housing society|chs)\b/g, "housing society");
}

type Region = {
  file: string; integrity: string; bounds: [number, number, number, number]; label: string;
  key: (text: string) => string; context: string[]; hint: RegExp; boundary: RegExp;
};
export const pune: Region = {
  file: "/places/pune-20270102.json", bounds: [73.69, 18.40, 74.02, 18.76],
  integrity: "sha256-9MLxME5WyMOJgsaAeZnbD0Y+dGjT9lcTAI/xGoyvRIc=",
  label: "Pune district, Maharashtra, India", key: puneKey,
  context: ["pune", "district", "maharashtra", "mh", "india", "महाराष्ट्र", "भारत"],
  hint: /\b(?:pune|pcmc|bhosari|411\d{3})\b|[\u0900-\u097f]/u,
  boundary: /(?:^| )(?:wasti|society|colony|nagar|peth|पेठ|नगर) /u,
};
const regions = [pune];

function inside([x,y]: Point, {bounds: [w,s,e,n]}: Region) {
  return x >= w && x <= e && y >= s && y <= n;
}

function labels(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 8 &&
    value.every(s => typeof s === "string" && s.length > 0 && s.length <= 120);
}
function valid(row: unknown, region: Region): row is Row {
  if (!Array.isArray(row) || row.length !== 6) return false;
  const [id, kind, name, aliases, point, context] = row;
  return typeof id === "string" && /^[nwr][1-9]\d{0,15}$/.test(id) &&
    ["area", "street", "society", "landmark"].includes(kind) &&
    labels([name]) && labels(aliases) && labels(context) &&
    Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) && inside(point as Point, region);
}

export function indexRegion(region: Region, data: unknown) {
  if (!data || typeof data !== "object" || !("license" in data) || data.license !== "ODbL-1.0" ||
      !("rows" in data) || !Array.isArray(data.rows) || !data.rows.length || data.rows.length > 10_000)
    throw Error("Invalid local index");
  const entries: [string, Row][] = [];
  const ids = new Set<string>();
  for (const row of data.rows) {
    if (!valid(row, region) || ids.has(row[0])) throw Error("Invalid local record");
    ids.add(row[0]);
    for (const name of new Set([row[2], ...row[3]].map(region.key))) {
      if (name) entries.push([name, row]);
    }
  }
  entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  function lowerBound(key: string) {
    let lo = 0, hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid][0] < key) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  return (text: string, center: Point, auto: boolean): Hit[] => {
    const query = region.key(text);
    if (!query || query.length > 240 || /^\d+$/.test(query)) return [];
    const hits = new Map<string, Hit>();
    const namedStreets = new Set<string>();
    function find(value: string, fallback?: "parent" | "number") {
      const broader = !!fallback;
      const parts = value.split(" ");
      // Try the full name first, then require evidence for every qualifier.
      for (let count = parts.length; count > 0; count--) {
        const prefix = parts.slice(0, count).join(" ");
        const context = parts.slice(count);
        for (let i = lowerBound(prefix); i < entries.length; i++) {
          const [alias, row] = entries[i];
          const [osm, kind, name, aliases, point, address] = row;
          const exact = alias === prefix;
          if (!exact && (context.length || broader || !auto || prefix.length < 3 || !alias.startsWith(prefix))) break;
          if (fallback === "parent" && kind !== "area") continue;
          if (broader && (kind === "landmark" || region.context.includes(alias))) continue;
          if (context.length) {
            const evidence = new Set([...region.context, ...region.key(address.join(" ")).split(" ")]);
            if (!context.every(w => evidence.has(w))) continue;
          }
          if (kind === "street" && exact && alias === region.key(name)) namedStreets.add(osm);
          const score = (broader ? 0 : exact ? 80 : 55 - Math.min(20, alias.length - prefix.length))
            + (kind === "area" ? 3 : 0) + (alias === region.key(name) ? 2 : 0)
            + Math.min(8, count * 2) - Math.min(12, metres(center, point) / 3000);
          if ((hits.get(osm)?.score ?? -Infinity) >= score) continue;
          const alternate = aliases.find(n => region.key(n) === alias) ??
            aliases.find(n => /[\u0900-\u097f]/u.test(n));
          hits.set(osm, { score, place: {
            osm, kind, name, point, broader, approximate: true,
            address: [alternate, ...address, region.label].filter(Boolean).join(", "),
            precision: kind === "landmark" ? undefined : "area",
          } });
        }
      }
    }
    find(query);
    if (!hits.size) {
      // Never promote a parent to the missing address or reuse its coordinates as a precise pin.
      const numbered = text.match(/^(?:(?:plot|house|flat|survey|gat)\s+(?:no\.?\s*)?)?\d+[a-z]?(?:[-/]\d+)*\s*,\s*(.+)$/i);
      if (numbered) find(region.key(numbered[1]), "number");
      const tail = query.split(region.boundary).at(-1);
      if (!hits.size && tail && tail !== query) find(tail, "parent");
    }
    return [...hits.values()]
      .filter(h => h.place.kind !== "street" || !namedStreets.size || namedStreets.has(h.place.osm!))
      .sort((a,b) => b.score - a.score).slice(0, 12);
  };
}

let cached: {region: Region; lookup: ReturnType<typeof indexRegion>} | undefined;
export async function localPlaces(text: string, center: Point, auto: boolean, signal: AbortSignal) {
  const region = regions.find(r => r.hint.test(r.key(text))) ?? regions.find(r => inside(center, r));
  if (!region) return [];
  if (cached?.region !== region) {
    const response = await fetch(region.file, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), credentials: "omit",
      integrity: region.integrity, redirect: "error",
    });
    if (!response.ok || Number(response.headers.get("Content-Length")) > 1500000) throw Error("Region unavailable");
    const data = await readJson(response.body, 1500000, 4000);
    signal.throwIfAborted();
    cached = { region, lookup: indexRegion(region, data) };
  }
  return cached.lookup(text, center, auto);
}

export function mergePlaces(text: string, center: Point, local: Hit[], remote: Place[]): Suggestion[] {
  // Keep the server's worldwide relevance order (including its city evidence).
  // A nearby match can move up, but a distant exact spelling cannot override
  // a more relevant provider hit just because its name is shorter.
  const base = remote[0] && words(remote[0].name) === words(text) ? 94 : 76;
  const ranked: Hit[] = remote.map((place, i) => ({
    place,
    score: (place.precision === "address" ? 110 : base) -
      i - Math.min(10, metres(center, place.point) / 4000),
  }));
  for (const hit of local) {
    // Keep an already resolved provider pin instead of downgrading it to an area.
    if (!remote.some(p => !p.approximate && sameSuggestion(p, hit.place))) ranked.push(hit);
  }
  ranked.sort((a,b) => b.score - a.score);
  const result: Suggestion[] = [];
  for (const {place} of ranked) {
    if (result.some(p => sameSuggestion(p, place))) continue;
    if (place.kind === "street" && result.some(p => p.kind === "street" &&
        words(p.name) === words(place.name))) continue;
    result.push(place);
    if (result.length === 6) break;
  }
  return result;
}

export function sameSuggestion(a: Place, b: Place) {
  return words(a.name).replaceAll(" ", "") === words(b.name).replaceAll(" ", "") &&
    metres(a.point, b.point) < 100;
}

export function osmLink(id: string) {
  const kind = id.startsWith("n") ? "node" : id.startsWith("w") ? "way" : "relation";
  return "https://www.openstreetmap.org/" + kind + "/" + id.slice(1);
}
