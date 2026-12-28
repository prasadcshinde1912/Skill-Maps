import { z } from "zod";
import type { Place } from "./navigation";

const label = z.string().trim().max(600).nullish();
const candidate = z.object({
  formatted: z.string().trim().min(1).max(600),
  name: label,
  address_line1: label,
  address_line2: label,
  street: label,
  housenumber: label,
  postcode: label,
  city: label,
  country: label,
  state: label,
  country_code: label,
  state_code: label,
  suburb: label,
  district: label,
  place_id: label,
  lat: z.number().min(-85.051129).max(85.051129),
  lon: z.number().min(-180).max(180),
  rank: z
    .object({
      confidence: z.number().min(0).max(1).optional(),
      match_type: label,
    })
    .nullish(),
});
type Candidate = z.infer<typeof candidate>;
const envelope = z.object({ results: z.array(z.unknown()).max(6) });
export function candidates(data: unknown) {
  return envelope.parse(data).results.flatMap((value) => {
    const parsed = candidate.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

const connectors = new Set(["of", "the", "and", "for"]);
const streetTypes = new Set(["road", "street", "lane", "avenue", "boulevard", "drive", "highway", "way"]);
const descriptors = new Set([
  ...streetTypes,
  "college",
  "institute",
  "university",
  "technology",
  "hospital",
  "library",
  "school",
  "building",
  "hotel",
  "park",
  "station",
  "airport",
  "tower",
  "centre",
  "center",
  "museum",
  "mall",
  "campus",
]);
const abbreviations = new Map([
  ["rd", "road"],
  ["st", "street"],
  ["ave", "avenue"],
  ["blvd", "boulevard"],
  ["ln", "lane"],
]);
function tokens(value: string) {
  const normalized = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1");
  return (normalized.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((t) => abbreviations.get(t) ?? t);
}
function important(words: string[]) {
  return words.filter((t) => !connectors.has(t));
}
// One edit or adjacent transposition. Never guess numbers, short words or postal codes.
function near(a: string, b: string) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1 || /\p{N}/u.test(a + b))
    return false;
  if (a.length < b.length) return near(b, a);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) return a.slice(i + 1) === b.slice(i);
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

// Remove low-information terms only. Never drop an unknown name, locality or house number.
export function shorterQuery(text: string) {
  const words = tokens(text);
  const core = important(words).filter((t) => !descriptors.has(t));
  if (core.length < 2 || core.length === words.length || core.join(" ").length > 160) return;
  return core.join(" ");
}

function evaluate(item: Candidate, query: string[], autocomplete: boolean) {
  const name = item.name || item.address_line1 || item.formatted.split(",")[0] || item.formatted;
  const address = item.formatted.startsWith(name + ", ")
    ? item.formatted.slice(name.length + 2)
    : item.formatted === name
      ? item.address_line2 || ""
      : item.formatted;
  const locality = tokens(
    [
      item.city,
      item.state,
      item.country,
      item.country_code,
      item.state_code,
      item.suburb,
      item.district,
      item.postcode,
    ].join(" "),
  );
  const secondary = tokens(item.address_line2 || address);
  const street = tokens([item.housenumber, item.street].join(" "));
  const numeric = query.some((t) => /\p{N}/u.test(t));
  const addressQuery = numeric || query.some((t) => streetTypes.has(t));
  const primary = important(tokens(name));
  const core = query.filter((t) => !locality.includes(t));
  // A POI on the right road is not itself the requested landmark.
  const targets = [primary];
  if (!item.name || addressQuery) {
    if (item.address_line1) targets.push(important(tokens(item.address_line1)));
    if (street.length && (!item.name || numeric)) targets.push(important(street));
  }
  const rank = item.rank;
  const precision =
    rank?.match_type === "full_match"
      ? 2
      : rank?.match_type === "inner_part"
        ? 1
        : rank?.match_type?.startsWith("match_by_")
          ? -2
          : 0;
  let best = -Infinity;
  let approximate = false;
  let expanded = false;
  for (const target of targets) {
    if (!target.length) continue;
    const remaining = [...target];
    let hits = 0,
      distinctive = 0,
      score = 0,
      miss = false,
      fuzzy = false,
      contextOnly = false;

    // A compound place name may be written as one or several words.
    const joined = core.join("") === target.join("") && core.length !== target.length;
    for (const [index, word] of query.entries()) {
      let found = remaining.indexOf(word);
      const local = locality.includes(word);
      let quality = 1;
      if (joined && !local) {
        hits++;
        distinctive++;
        score += 10;
        remaining.length = 0;
        continue;
      }
      if (found < 0 && autocomplete && index === query.length - 1 && !/\p{N}/u.test(word)) {
        found = remaining.findIndex((t) => t.startsWith(word));
        quality = 0.9;
      }
      if (found < 0 && !local) {
        found = remaining.findIndex((t) => near(t, word));
        quality = 0.7;
      }
      if (found >= 0) {
        const [token] = remaining.splice(found, 1);
        const strong = !descriptors.has(token) && !local;
        hits++;
        if (strong) distinctive++;
        score += quality * (strong ? 12 : local ? 3 : 5);
        if (quality === 0.7) fuzzy = true;
      } else if (local) {
        score += 4;
      } else if (
        autocomplete &&
        index === query.length - 1 &&
        word.length >= 2 &&
        locality.some((t) => t.startsWith(word))
      ) {
        score += 2;
      } else if (
        secondary.includes(word) &&
        !street.includes(word) &&
        !descriptors.has(word) &&
        !/\p{N}/u.test(word)
      ) {
        contextOnly = true;
        score += 1;
      } else {
        miss = true;
        break;
      }
    }
    if (miss || !hits) continue;
    // Incidental address text cannot complete a different place name.
    if (contextOnly && remaining.length && !addressQuery) continue;
    if (!distinctive && remaining.length && !query.every((t) => locality.includes(t))) continue;
    if (!distinctive && contextOnly && !addressQuery) continue;
    if (
      numeric &&
      item.housenumber &&
      query.some(
        (t) => /^\d+[a-z]?$/.test(t) && t !== item.postcode && !tokens(item.housenumber!).includes(t),
      )
    )
      continue;
    if (
      !addressQuery &&
      remaining.length > 1 &&
      hits < remaining.length &&
      (!autocomplete || query.length > 1)
    )
      continue;
    if (!addressQuery && remaining.length && fuzzy && hits === 1) continue;
    if (!addressQuery && remaining.some((t) => descriptors.has(t)) && hits >= 2) continue;
    score += (!remaining.length ? 12 : 0) - remaining.length * 4 + precision + (rank?.confidence ?? 0) * 5;
    if (item.city?.toLowerCase() === "pune" && item.country_code === "in") score += 1;
    // Prefer the requested name over a longer venue name containing the locality.
    if (core.length && core.join(" ") === target.join(" ")) score += 3;
    if (score > best) {
      best = score;
      expanded = remaining.length > 0;
      approximate = fuzzy || (expanded && !autocomplete) || precision < 0;
    }
  }
  if (!Number.isFinite(best)) return;
  const place: Place = { name, address, point: [item.lon, item.lat] };
  return {
    place,
    score: best,
    approximate,
    expanded,
    id: item.place_id,
    key: primary.join(""),
    formatted: tokens(item.formatted).join(" "),
  };
}

type Match = NonNullable<ReturnType<typeof evaluate>>;
function same(a: Match, b: Match) {
  if (a.id && a.id === b.id) return true;
  if (a.key !== b.key) return false;
  const [x, y] = a.place.point,
    [u, v] = b.place.point;
  return (
    a.formatted === b.formatted || Math.hypot((x - u) * Math.cos((y * Math.PI) / 180), y - v) * 111320 < 80
  );
}
export function rankPlaces(items: Candidate[], text: string, autocomplete: boolean, fallback = false) {
  const query = important(tokens(text));
  if (!query.length) return [];
  const matches = items
    .map((item) => evaluate(item, query, autocomplete))
    .filter((m): m is Match => !!m)
    .sort((a, b) => b.score - a.score);
  // When a complete name exists, discard businesses that merely contain it.
  const complete = matches.some((m) => !m.expanded);
  const unique: Match[] = [];
  for (const match of matches) {
    if (complete && match.expanded) continue;
    if (!unique.some((other) => same(match, other))) unique.push(match);
  }
  return unique.map(({ place, approximate }) =>
    approximate || fallback ? { ...place, approximate: true } : place,
  );
}
