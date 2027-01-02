// Shared text normalization, never used to manufacture a display address.
const variants = new Map(
  Object.entries({
    rd: "road",
    ln: "lane",
    nr: "near",
    opp: "opposite",
    bhnd: "behind",
    vlg: "village",
    vill: "village",
    tal: "taluka",
    tehsil: "taluka",
    tahsil: "taluka",
    dist: "district",
    distt: "district",
    soc: "society",
    socy: "society",
    hsg: "housing",
    bldg: "building",
    apt: "apartment",
    apts: "apartments",
    bangalore: "bengaluru",
    bombay: "mumbai",
    poona: "pune",
    madras: "chennai",
    calcutta: "kolkata",
    gurgaon: "gurugram",
  }),
);
const numbered =
  /\b(survey|plot|house|flat|gat|khasra|khata|door|unit|site|cts|shop)\s+(?:no\s+)?([a-z]?\d+[a-z]?(?:[\/-][a-z0-9]+)*|[a-z]-\d+[a-z]?)\b/gi;
const postal = /\b[1-9]\d{5}\b/;
const ordinals = new Map([
  ["first", "1st"], ["second", "2nd"], ["third", "3rd"], ["fourth", "4th"],
  ["fifth", "5th"], ["sixth", "6th"], ["seventh", "7th"], ["eighth", "8th"],
  ["ninth", "9th"], ["tenth", "10th"],
]);

// Equivalent spellings on numbered streets only. Keep place names and the
// provider's display address intact (e.g. "Fifth Avenue Theatre").
export function numberedStreet(text: string) {
  return text.replace(/^(\d+[a-z]?\s+)([a-z]+)(?=\s+(?:avenue|ave|street|st)\b)/i,
    (_, house, word) => house + (ordinals.get(word.toLowerCase()) ?? word));
}
const context =
  /\b(society|apartment[s]?|village|taluka|district|near|opposite|behind|landmark|sector|colony|india)\b/i;

export function normalizeAddress(input: string) {
  return input
    .normalize("NFKC")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/[–—]/g, "-")
    .replace(/[;|]+/g, ",")
    .replace(/\b(?:pin\s*(?:code)?|postal\s*code)\s*[:#-]?\s*(?=\d)/gi, "")
    .replace(/\b([1-9]\d{2})[\s-]+(\d{3})\b/g, "$1$2")
    .replace(/^(?:no\.?|#)\s*(?=[a-z]?-?\d)/i, "House ")
    .replace(/\bC\.\s*T\.\s*S\.?/gi, "CTS")
    .replace(
      /\b(?:s\.?\s*no|sr\.?\s*(?:no|number)|s\.?\s*r\.?\s*no|sy\.?\s*no|s\.?\s*number|survey\s*(?:no|number)|survey)\.?\s*[:#-]?\s*(?=[a-z]?-?\d)/gi,
      "Survey ",
    )
    .replace(/\b(?:h\.?\s*no|house\s*(?:no|number)|house)\.?\s*[:#-]?\s*(?=[a-z]?-?\d)/gi, "House ")
    .replace(
      /\b(plot|gat|flat|khasra|khata|unit|site|door|shop|cts)\s*(?:number|no)?\.?\s*[:#-]?\s*(?=[a-z]?-?\d)/gi,
      "$1 ",
    )
    .replace(/\bC\.?\s*H\.?\s*S\b\.?/gi, "housing society")
    .replace(/\bco[ -]?op(?:erative)?\b\.?/gi, "cooperative")
    .replace(/\b[A-Za-z]+\b\.?/g, (word) => variants.get(word.replace(/\.$/, "").toLowerCase()) ?? word)
    .replace(/(\d)\s+[-]\s+(?=[a-z]\b)/gi, "$1-")
    .replace(/(\d)\s*\/\s*(?=[a-z0-9])/gi, "$1/")
    .replace(/\s+[-–]\s+(?=\d{6}\b)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/^[, ]+|[, ]+$/g, "")
    .trim();
}

export function addressPlan(input: string) {
  const text = normalizeAddress(input);
  const pin = text.match(postal)?.[0];
  const numbers = Array.from(text.matchAll(numbered), (m) => ({
    kind: m[1].toLowerCase(),
    number: m[2].toLowerCase(),
  }));
  const bare = /^(\d+[a-z]?(?:[\/-][a-z0-9]+)*)\b/i.exec(text)?.[1];
  if (bare && bare !== pin) numbers.unshift({ kind: "house", number: bare.toLowerCase() });
  // A named wasti/vasti followed by a parent locality and city may be missing
  // from the provider. Broaden only on explicit submitted searches and never
  // guess a building or treat the parent locality as the original place.
  const suffix = text.match(/\b(?:wasti|vasti)\s*,?\s+([\p{L}\p{M}]+(?:[ ,]+[\p{L}\p{M}]+)+)$/iu)?.[1];
  const localityFallback = !numbers.length && !pin && !!suffix &&
    !/\b(?:road|street|lane|station|school|hospital|college|shop|temple|park)\b/i.test(suffix);
  // Commas provide explicit worldwide component boundaries. For unnumbered
  // addresses retain the complete parent hierarchy, including region/country.
  const components = text.split(",").map(part => part.trim()).filter(Boolean);
  const hierarchicalFallback = !numbers.length && !pin && components.length >= 3 &&
    components.every(part => /\p{L}/u.test(part)) && !/\p{N}/u.test(text);
  const detailed = !!numbers.length || context.test(text) || !!pin || localityFallback || hierarchicalFallback;
  // Indian-style addresses sometimes end in a two-digit locality/postal
  // shorthand. Keep it in the full query; it is NOT a six-digit PIN.
  // Drop it only from explicit broad searches of numbered, locality-marked
  // addresses. Such fallback hits may identify an area, never a building.
  const shortSuffix = !!numbers.length && !pin &&
    /\b(?:nagar|wasti|vasti|peth|chowk)\b/i.test(text) && /\s\d{2}$/.test(text);
  const broader: string[] = [];
  function add(query: string) {
    const clean = (shortSuffix ? query.replace(/\s\d{2}$/, "") : query)
      .replace(/\s+/g, " ")
      .replace(/(,\s*)+/g, ", ")
      .replace(/^[, ]+|[, ]+$/g, "")
      .trim();
    if (
      !/^india$/i.test(clean) &&
      clean.length >= 3 &&
      clean.length <= 200 &&
      clean.toLowerCase() !== text.toLowerCase() &&
      !broader.includes(clean)
    )
      broader.push(clean);
  }
  if (detailed && !hierarchicalFallback) {
    const stripped = (bare && bare !== pin ? text.slice(bare.length) : text)
      .replace(numbered, " ")
      .replace(/\b(?:near|behind|opposite|landmark|village|taluka|district)\b\s*:?/gi, " ");
    add(stripped);
    const chunks = stripped
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && !/^india$/i.test(s) && s !== pin);
    if (chunks.length > 2) {
      const tail = chunks.slice(-2);
      if (pin && !tail.join(" ").includes(pin)) tail.push(pin);
      add(tail.join(", "));
    }

    if (chunks.length === 1) {
      // Without commas, use explicit component boundaries rather than guessing
      // how many words belong to a society, road or locality name.
      const after = text.split(
        /\b(?:near|behind|opposite|landmark|village|society|apartments?|road|lane|colony|nagar|wasti|vasti|peth|chowk)\b\s*:?/i,
      );
      if (after.length > 1) {
        const suffix = after.at(-1)!.trim();
        if (suffix) add(pin && !suffix.includes(pin) ? suffix + " " + pin : suffix);
      }
    }
    if (chunks.length === 2 && pin && !chunks[1].includes(pin)) add(chunks[1] + " " + pin);
    if (pin) add(pin);
    else if (chunks.length >= 2) add(chunks.at(-1)!);
  }
  if (hierarchicalFallback) add(components.slice(1).join(", "));
  else if (localityFallback && suffix) add(suffix);
  return { text, pin, numbers, detailed, shortSuffix, localityFallback, hierarchicalFallback, broader: broader.slice(0, 2) };
}
export type AddressPlan = ReturnType<typeof addressPlan>;
