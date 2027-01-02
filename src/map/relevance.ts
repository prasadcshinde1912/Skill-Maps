import { addressPlan, normalizeAddress, numberedStreet, type AddressPlan } from "./address.ts";
import { z } from "zod";
import type { Place } from "./navigation";

const label = z.string().trim().max(600).nullish();
const candidate = z.object({
  result_type: label,
  village: label,
  neighbourhood: label,
  county: label,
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
      confidence_building_level: z.number().min(0).max(1).optional(),
      confidence: z.number().min(0).max(1).optional(),
      match_type: label,
    })
    .nullish(),
});
type Candidate = z.infer<typeof candidate>;
// Allow room for duplicates and unrelated homonyms in one provider request.
const displayLimit = 6;
export const candidateLimit = (auto: boolean) => auto ? 2 * displayLimit : displayLimit;
const envelope = (auto: boolean) => z.object({ results: z.array(z.unknown()).max(candidateLimit(auto)) });
const suggestions = envelope(true);
const submitted = envelope(false);
export function candidates(data: unknown, auto = false) {
  return (auto ? suggestions : submitted).parse(data).results.flatMap((value) => {
    const parsed = candidate.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

const connectors = new Set(["of", "the", "and", "for"]);
const countryAliases = new Map([["us", "usa"], ["gb", "uk"], ["ae", "uae"]]);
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
  const normalized = numberedStreet(normalizeAddress(value))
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

function evaluate(item: Candidate, query: string[], autocomplete: boolean, prefix?: string) {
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
      item.village,
      item.neighbourhood,
      item.county,
      item.postcode,
    ].join(" "),
  );
  // Administrative relationships are supplemental context only, not pins.
  // Keep rules geographically scoped and cite public municipal evidence.
  const country = item.country_code?.toLowerCase();
  const city = tokens(item.city || "").join(" ");
  const state = (item.state_code || item.state || "").toLowerCase();
  // https://www.pcmcindia.gov.in/pdf/Combined_Volume_I.pdf#page=19
  if (country === "in" && ["mh", "maharashtra"].includes(state) && city === "pimpri chinchwad") locality.push("pune");
  // https://www.city.minato.tokyo.jp/easyjp/en/about/introduce.html
  // Multiple Japanese municipalities use Minato; require Tokyo-area coordinates.
  if (country === "jp" && city === "minato" && item.lat >= 35.5 && item.lat <= 35.9 && item.lon >= 139.4 && item.lon <= 140) locality.push("tokyo");
  const alias = countryAliases.get(country ?? "");
  if (alias) locality.push(alias);
  const secondary = tokens(item.address_line2 || address);
  const street = tokens([item.housenumber, item.street].join(" "));
  const numeric = query.some((t) => /\p{N}/u.test(t));
  const addressQuery = numeric || query.some((t) => streetTypes.has(t));
  const primary = important(tokens(name));
  // A literal, ordered start to a name can legitimately have words still to
  // come. Do not extend fuzzy, generic-only, reordered or numeric matches.
  const startsName = autocomplete && !numeric && query.length >= 2 &&
    query.slice(0, -1).some(t => !descriptors.has(t) && t.length >= 2) &&
    query.every((word, i) => primary[i] === word ||
      (i === query.length - 1 && primary[i]?.startsWith(prefix ?? word)));
  // A city can be part of a landmark's name. Prefer independent evidence
  // for that city over a namesake elsewhere in the world.
  const localName = startsName && [item.city, item.suburb, item.village, item.district].some(part => {
    if (!part) return false;
    const words = important(tokens(part));
    return words.length > 0 && words.length < query.length &&
      words.every((word, i) => query[i] === word);
  });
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
        found = remaining.findIndex((t) => t.startsWith(prefix ?? word));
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
        (word.length >= 2 || (!remaining.length && hits >= 2)) &&
        locality.some((t) => t.startsWith(prefix ?? word))
      ) {
        score += !remaining.length && hits >= 2 ? 8 : 2;
      } else if (
        secondary.includes(word) &&
        !primary.includes(word) &&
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
    if (!startsName && !distinctive && remaining.length && !query.every((t) => locality.includes(t))) continue;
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
      !startsName &&
      remaining.length > 1 &&
      hits < remaining.length &&
      (!autocomplete || query.length > 1)
    )
      continue;
    if (!addressQuery && remaining.length && fuzzy && hits === 1) continue;
    if (!startsName && !addressQuery && remaining.some((t) => descriptors.has(t)) && hits >= 2) continue;
    score += (!remaining.length ? 12 : 0) - remaining.length * 4 + precision + (rank?.confidence ?? 0) * 5;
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
    localName: localName && primary.length <= query.length + 1,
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
    Math.hypot((x - u) * Math.cos((y * Math.PI) / 180), y - v) * 111320 < 80
  );
}
const areas = new Set([
  "postcode",
  "locality",
  "village",
  "city",
  "district",
  "suburb",
  "neighbourhood",
  "county",
  "state",
  "country",
  "street",
]);
const relations = new Set(["near", "opposite", "behind", "landmark", "village", "taluka", "district"]);

function addressMatch(
  item: Candidate,
  plan: AddressPlan,
  query: string[],
  autocomplete: boolean,
  fallback: boolean,
  prefix?: string,
) {
  const area = areas.has(item.result_type ?? "");
  if (fallback && (plan.shortSuffix || plan.localityFallback) && !area) return;
  if (fallback && plan.hierarchicalFallback && !["locality","village","city","district","suburb","neighbourhood","county"].includes(item.result_type ?? "")) return;
  if (plan.pin) {
    const postcode = normalizeAddress(item.postcode || "");
    if (postcode !== plan.pin) return;
    // Only a standalone PIN is scoped to India. Other countries also use
    // six-digit postal codes, so preserve explicit worldwide context.
    if (
      item.country_code &&
      item.country_code.toLowerCase() !== "in" &&
      (query.length === 1 || /\bindia\b/i.test(plan.text))
    )
      return;
    if (query.length === 1 && query[0] === plan.pin && item.result_type !== "postcode") return;
  }
  if (!fallback && plan.numbers.length) {
    // An incidental sector, subdivision or postal number cannot verify a building.
    const line = [item.name, item.address_line1].filter(Boolean).join(", ");
    const explicit = addressPlan(line).numbers;
    const house = item.housenumber?.toLowerCase().trim();
    if (
      !plan.numbers.every(({ kind, number }) =>
        kind === "house" && house
          ? house === number
          : explicit.some((n) => n.kind === kind && n.number === number),
      )
    )
      return;
    // A house number by itself cannot identify a building. A named venue
    // with a matching street address can still be offered as a place.
    if (!plan.pin && !/\p{L}/u.test(plan.broader[0] ?? "")) return;
    if (/\b(near|opposite|behind|landmark)\b/i.test(plan.text)) return;
    if ((!item.result_type || item.result_type === "amenity") && !plan.pin && /^\d/.test(plan.text))
      return evaluate(item, query, autocomplete);
    if (
      item.result_type !== "building" ||
      item.rank?.match_type !== "full_match" ||
      (item.rank.confidence_building_level ?? item.rank.confidence ?? 0) < 0.9
    )
      return;
    const evidence = [
      item.name,
      item.address_line1,
      [item.housenumber, item.street].join(" ").trim(),
      item.suburb,
      item.neighbourhood,
      item.village,
      item.city,
      item.district,
      item.county,
      item.state,
      item.state_code,
      item.country,
      item.country_code,
      countryAliases.get(item.country_code?.toLowerCase() ?? ""),
      item.postcode,
    ].flatMap(value => value ? tokens(value) : []);
    const last = query.at(-1)!;
    const partial = autocomplete && /^\p{L}[\p{L}\p{M}]+$/u.test(last) &&
      !evidence.includes(last) && evidence.some(t => t.startsWith(last));
    if (!query.every((t, i) => t === "house" || evidence.includes(t) || (partial && i === query.length - 1)))
      return;
    const match = evaluate(
      item,
      important(tokens(item.name || item.address_line1 || item.formatted.split(",")[0])),
      false,
    );
    if (match) {
      if (partial) match.approximate = true;
      else match.place.precision = "address";
      return match;
    }
    return;
  }
  const match = evaluate(item, query, autocomplete, prefix);
  if (!match || (fallback && plan.detailed && match.expanded)) return;
  if (plan.detailed && !area && item.result_type) {
    const locality = tokens([item.city, item.suburb, item.postcode, item.state, item.country].join(" "));
    if (query.every((t) => locality.includes(t))) return;
  }
  if (area) {
    match.place.precision = "area";
    match.approximate = true;
  } else if (plan.detailed && (fallback || /\b(near|opposite|behind|landmark)\b/i.test(plan.text))) {
    match.place.precision = "nearby";
    match.approximate = true;
  }
  return match;
}

export function rankPlaces(
  items: Candidate[],
  text: string,
  autocomplete: boolean,
  fallback = false,
  plan: AddressPlan = addressPlan(text),
) {
  const query = important(tokens(text)).filter((t) => !plan.detailed || !relations.has(t));
  if (!query.length) return [];
  // An unfinished "St" may mean "Station", even though a complete St.
  // is also a common abbreviation for Street.
  const last = autocomplete ? text.toLowerCase().match(/[a-z]+$/)?.[0] : undefined;
  const prefix = last && abbreviations.get(last) === query.at(-1) ? last : undefined;
  const matches = items
    .map((item) => addressMatch(item, plan, query, autocomplete, fallback, prefix))
    .filter((m): m is Match => !!m)
    .sort((a, b) => {
      if (autocomplete && plan.numbers.length) {
        const exact = Number(b.place.precision === "address") - Number(a.place.precision === "address");
        if (exact) return exact;
      }
      return Number(b.localName) - Number(a.localName) || b.score - a.score;
    });
  // When a complete name exists, discard businesses that merely contain it.
  const complete = matches.some((m) => !m.expanded);
  const completeLocal = matches.some((m) => !m.expanded && m.localName);
  const unique: Match[] = [];
  for (const match of matches) {
    if (complete && match.expanded && (!match.localName || completeLocal)) continue;
    if (!unique.some((other) => same(match, other))) unique.push(match);
    if (unique.length === displayLimit) break;
  }
  return unique.map(({ place, approximate }) =>
    approximate || fallback ? { ...place, approximate: true } : place,
  );
}
