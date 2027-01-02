import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { openBudget } from "../src/map/budget.ts";
import { navigate } from "../src/map/navigation.ts";

const origin = "http://localhost:3000";
const search = { action: "search", text: "Pune" };
const from = [73.85, 18.52],
  to = [73.88, 18.53];
const route = { action: "route", mode: "walk", from, to };
const geometry = { type: "MultiLineString", coordinates: [[from, to]] };
const reserve = () => () => {};
function run(body, transport, options = {}) {
  const req = new Request(origin + "/api/navigation", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { host: "localhost:3000", origin, "content-type": "application/json", ...options.headers },
  });
  return navigate(
    req,
    options.key ?? "test",
    options.reserve ?? reserve,
    transport ??
      (() => {
        throw Error();
      }),
  );
}
test("validated gateway refuses invalid input before admission", async () => {
  let count = 0;
  for (const body of [
    { ...search, text: "a" },
    { ...search, text: "a".repeat(3000) },
    { ...route, from: to },
    { ...route, to: [30, 89] },
    { ...route, mode: "bus" },
    { ...search, url: origin },
  ]) {
    assert.equal(
      (
        await run(body, null, {
          reserve: () => {
            count++;
          },
        })
      ).status,
      400,
    );
  }
  assert.equal(count, 0);
  assert.equal((await run(search, null, { headers: { origin: "https://other.test" } })).status, 403);
  assert.equal((await run(search, null, { key: "" })).status, 503);
  assert.equal((await run(search, null, { reserve: () => null })).status, 429);
});
test("autocomplete and forward search are country-neutral without filtering or forwarding raw fields", async () => {
  for (const action of ["autocomplete", "search"]) {
    let url;
    const response = await run({ ...search, action }, (u) => {
      url = u;
      return Response.json({
        results: [{ formatted: "Pune", lat: 18.52, lon: 73.85, unexpected: "private" }],
      });
    });
    assert.equal(url.pathname, "/v1/geocode/" + action);
    assert.equal(url.searchParams.get("bias"), "countrycode:none");
    assert.equal(url.searchParams.has("filter"), false);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), { results: [{ name: "Pune", point: from, address: "" }] });
  }
});
test("metric routes use lat,lon inputs and preserve GeoJSON order for all modes", async () => {
  for (const mode of ["drive", "bicycle", "walk"]) {
    let url, charged;
    const response = await run(
      { ...route, mode },
      (u) => {
        url = u;
        return Response.json({
          features: [{ geometry, properties: { mode, time: 120, distance: 3350, distance_units: "meters" } }],
        });
      },
      {
        reserve: () => (meters) => {
          charged = meters;
        },
      },
    );
    assert.equal(url.searchParams.get("waypoints"), "18.52,73.85|18.53,73.88");
    assert.equal(url.searchParams.get("mode"), mode);
    assert.equal(charged, 3350);
    assert.deepEqual(await response.json(), { geometry, time: 120, distance: 3350 });
  }
});
test("missing, malformed and failed routes never produce estimates or raw errors", async () => {
  for (const [data, status] of [
    [{ features: [] }, 404],
    [{ features: [{ geometry, properties: { mode: "walk", time: 20 } }] }, 502],
    [{ features: [{ properties: { mode: "walk", distance: 100, time: 10 } }] }, 502],
    [{}, 502],
  ]) {
    const response = await run(route, () => Response.json(data));
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /distance|geometry|time/);
  }
  const response = await run(route, () => new Response("private", { status: 429 }));
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), {});
});
test("two connections share rolling burst and daily credit reservations across restarts", () => {
  const dir = mkdtempSync(tmpdir() + "/skillmap-");
  const path = dir + "/test.db";
  const a = openBudget(path),
    b = openBudget(path);
  try {
    const settle = a.reserve(true, 0);
    settle(1500000);
    for (let i = 0; i < 3; i++) assert.ok(b.reserve(false, 0));
    assert.equal(a.reserve(true, 999), null);
    for (let i = 1; i <= 23; i++) assert.ok(b.reserve(true, i * 1000));
    assert.equal(a.reserve(true, 24000), null);
    for (let i = 1; i <= 70; i++) assert.ok(a.reserve(false, 24000 + i * 1000));
  } finally {
    a.close();
    b.close();
  }
  const c = openBudget(path);
  try {
    assert.equal(c.reserve(false, 200000), null);
    assert.ok(c.reserve(false, 86400000));
  } finally {
    c.close();
    rmSync(dir, { recursive: true });
  }
});

// Synthetic provider fixtures. No fixture coordinates are used by the application.
function place(name, city = "Pune", extra = {}) {
  return {
    name,
    city,
    formatted: name + ", " + city,
    lat: 18.52,
    lon: 73.85,
    rank: { confidence: 0, match_type: "full_match" },
    ...extra,
  };
}
async function lookup(text, results, action = "autocomplete") {
  const response = await run({ text, action }, () => Response.json({ results }));
  assert.equal(response.status, 200);
  return (await response.json()).results;
}
test("distinctive tokens beat shared institute words, including after shortening", async () => {
  const text = "Cusrow Wadia Institute of Technology Pune";
  const wrong = place("K.E. Society Rajarambapu Institute of Technology", "Pimpri-Chinchwad", {
    rank: { confidence: 1, match_type: "full_match" },
  });
  assert.deepEqual(await lookup(text, [wrong]), []);
  const requests = [];
  let reserved = 0;
  const response = await run(
    { text, action: "search" },
    (url) => {
      requests.push(url.searchParams.get("text"));
      return Response.json({
        results:
          requests.length === 1 ? [] : [place("Wadia College"), place("Bai Jerbai Wadia Library"), wrong],
      });
    },
    {
      reserve: () => {
        reserved++;
        return () => {};
      },
    },
  );
  assert.deepEqual(requests, [text, "cusrow wadia pune"]);
  assert.equal(reserved, 2);
  assert.deepEqual(await response.json(), { results: [] });
});
test("college typo ranks the campus above libraries, hospitals, flyovers and duplicates", async () => {
  const campus = place("Wadia College", "Pune", {
    formatted: "Wadia College, 19, Bund Garden Road, Pune - 411001, MH, India",
    address_line2: "Pune",
  });
  for (const action of ["search", "autocomplete"]) {
    const results = await lookup(
      "Wadia collage Pune",
      [
        place("Bai Jerbai Wadia Library"),
        place("N. M. Wadia Hospital"),
        place("Wadia College Flyover"),
        place("NOWROSJEE WADIA COLLEGE"),
        campus,
        { ...campus, lat: 18.5201 },
      ],
      action,
    );
    assert.deepEqual(results, [
      {
        name: "Wadia College",
        address: "19, Bund Garden Road, Pune - 411001, MH, India",
        point: from,
        approximate: true,
      },
    ]);
  }
});
test("street numbers, postcodes and locations cannot be substituted by a near match", async () => {
  const correct = place("Sherlock Holmes Museum", "London", {
    address_line1: "221B Baker Street",
    formatted: "221B Baker Street, London, NW1 6XE, United Kingdom",
    housenumber: "221B",
    street: "Baker Street",
  });
  const matches = await lookup("221B Baker St London", [
    place("221A Baker Street", "London"),
    place("221B Baker Street", "Sydney"),
    correct,
  ]);
  assert.deepEqual(matches, [{ name: "Sherlock Holmes Museum", address: correct.formatted, point: from }]);
  assert.deepEqual(await lookup("411001", [place("411002")]), []);
  assert.deepEqual(
    await lookup("77 Lake Road Delhi", [
      place("Lake Road", "Delhi", { formatted: "Lake Road, Sector 77, Delhi" }),
    ]),
    [],
  );
  assert.deepEqual(
    await lookup("Baker Street London", [place("Coffee Shop", "London", { street: "Baker Street" })]),
    [],
  );
});
test("worldwide spelling, spacing, punctuation, scripts, prefixes and transpositions", async () => {
  for (const [query, name, city] of [
    ["Shaniwar Wada Pune", "Shaniwarwada", "Pune"],
    ["São Paulo", "Sao Paulo", "Sao Paulo"],
    ["東京駅", "東京駅", "東京"],
    ["पुणे", "पुणे", "पुणे"],
    ["King’s Cross, London", "King's Cross", "London"],
    ["Eiffle Tower Paris", "Eiffel Tower", "Paris"],
    ["Brandenburg Ga", "Brandenburg Gate", "Berlin"],
    ["Opera House Syd", "Opera House", "Sydney"],
    ["Grand Central Ter", "Grand Central Terminal", "New York"],
  ]) {
    const matches = await lookup(query, [place("Central Library", "Pune"), place(name, city)]);
    assert.equal(matches.length, 1, query);
    assert.equal(matches[0].name, name);
  }
});
test("unrelated facilities and incidental address words do not establish identity", async () => {
  for (const [query, wrong] of [
    ["Mercury Institute of Technology Mumbai", place("Venus Institute of Technology", "Mumbai")],
    ["Shaniwar Wada Pune", place("Nana Wada", "Pune", { address_line2: "Shaniwar Peth, Pune" })],
    ["Royal Hospital Delhi", place("Royal Library", "Delhi")],
    ["Pacific School Sydney", place("School Road", "Sydney")],
    ["East Park Boston", place("West Park", "Boston")],
    ["Unknown Palace Jaipur", place("Jaipur", "Jaipur")],
    ["Eiffel Tower Paris", place("Eiffel Tower", "Las Vegas")],
  ])
    assert.deepEqual(await lookup(query, [wrong]), [], query);
});
test("provider confidence and address match type break ties, preserve distant branches", async () => {
  const results = await lookup("Atlas Books", [
    place("Atlas Books", "Rome", { lon: 12, rank: { confidence: 0.3, match_type: "full_match" } }),
    place("Atlas Books", "Paris", {
      lon: 2,
      rank: { confidence: 1, match_type: "match_by_city_or_disrict" },
    }),
    place("Atlas Books", "Berlin", { lon: 13, rank: { confidence: 1, match_type: "full_match" } }),
  ]);
  assert.deepEqual(
    results.map((p) => p.address),
    ["Berlin", "Rome", "Paris"],
  );
});
test("only explicit search retries once, still requires original terms and marks approximate", async () => {
  const text = "Orchard Museum Vienna";
  for (const action of ["autocomplete", "search"]) {
    let calls = 0;
    const response = await run({ text, action }, () =>
      Response.json({ results: ++calls === 1 ? [] : [place("Orchard Museum", "Vienna")] }),
    );
    assert.equal(calls, action === "search" ? 2 : 1);
    const { results } = await response.json();
    if (action === "search") assert.equal(results[0].approximate, true);
    else assert.deepEqual(results, []);
  }
  let calls = 0;
  const response = await run({ action: "search", text }, () => Response.json({ results: [] }), {
    reserve: () => (++calls === 1 ? () => {} : null),
  });
  assert.equal(response.status, 429);
  assert.equal(calls, 2);
});
test("an exact landmark beats hotels and names padded with a city", async () => {
  const matches = await lookup("Eiffel Tower Paris", [
    place("Paris Eiffel Tower", "Paris"),
    place("Novotel Paris Centre Eiffel Tower", "Paris"),
    place("Eiffel Tower", "Paris"),
  ]);
  assert.equal(matches[0].name, "Eiffel Tower");
  assert.ok(!matches.some((p) => p.name.includes("Novotel")));
});
test("wrong city in a street, generic words and invalid coordinates cannot validate a place", async () => {
  const wrong = place("Oak Museum", "London", {
    street: "Oxford Road",
    address_line2: "Oxford Road, London",
  });
  assert.deepEqual(await lookup("Oak Museum Oxford", [wrong]), []);
  assert.deepEqual(
    await lookup("Pioneer Institute Delhi", [
      place("Institute", "Delhi", { address_line2: "Pioneer Road, Delhi" }),
    ]),
    [],
  );
  assert.deepEqual(await lookup("Atlas Books", [place("Atlas Books", "Berlin", { lat: 95 })]), []);
});
test("exact search and provider failures never spend a fallback credit", async () => {
  for (const status of [200, 429, 500]) {
    let calls = 0;
    const response = await run({ action: "search", text: "River Park Boston" }, () => {
      calls++;
      return Response.json({ results: [place("River Park", "Boston")] }, { status });
    });
    assert.equal(calls, 1);
    assert.equal(response.status, status === 500 ? 502 : status);
  }
});
test("cancelling after the first response prevents fallback admission", async () => {
  const controller = new AbortController();
  const req = new Request(origin + "/api/navigation", {
    method: "POST",
    signal: controller.signal,
    headers: { host: "localhost:3000", origin, "content-type": "application/json" },
    body: JSON.stringify({ action: "search", text: "River Park Boston" }),
  });
  let calls = 0;
  await navigate(
    req,
    "test",
    () => {
      calls++;
      return () => {};
    },
    () => {
      controller.abort();
      return Response.json({ results: [] });
    },
  );
  assert.equal(calls, 1);
});

test("single-leg guidance validates step continuity, geometry, times and distances", async () => {
  const points = [
    [73.85, 18.52],
    [73.851, 18.52],
    [73.851, 18.521],
  ];
  const steps = [
    {
      from_index: 0,
      to_index: 1,
      time: 50,
      distance: 105,
      instruction: { text: "Head east.", type: "StartAt", unexpected: "secret" },
    },
    {
      from_index: 1,
      to_index: 2,
      time: 60,
      distance: 111,
      instruction: { text: "Turn left.", type: "Left" },
    },
    {
      from_index: 2,
      to_index: 2,
      time: 0,
      distance: 0,
      instruction: { text: "Destination reached.", type: "DestinationReached" },
    },
  ];
  const leg = { time: 110, distance: 216, steps };
  const feature = {
    geometry: { type: "MultiLineString", coordinates: [points] },
    properties: { legs: [leg], mode: "walk", time: 110, distance: 216 },
  };
  const send = (f) =>
    run({ ...route, to: points[2] }, (url) => {
      assert.equal(url.searchParams.get("details"), "instruction_details");
      return Response.json({ features: [f] });
    });
  const valid = await send(feature);
  assert.equal(valid.status, 200);
  const data = await valid.json();
  assert.equal(data.steps.length, 3);
  assert.deepEqual(data.steps[0].instruction, { text: "Head east.", type: "StartAt" });
  for (const change of [
    { from_index: 1 },
    { to_index: 4 },
    { to_index: 0.5 },
    { to_index: -1 },
    { distance: -1 },
    { distance: 0 },
    { time: -1 },
    { time: 500 },
    { instruction: { text: " " } },
  ]) {
    const f = structuredClone(feature);
    Object.assign(f.properties.legs[0].steps[0], change);
    assert.equal((await send(f)).status, 502);
  }
  for (const change of [
    (f) => (f.properties.legs = []),
    (f) => (f.properties.legs[0].distance = 8888),
    (f) => f.properties.legs[0].steps.pop() && f.properties.legs[0].steps.pop(),
    (f) => (f.geometry.coordinates[0][1] = [180, 90]),
    (f) => (f.geometry.coordinates[0][1] = [-100, 5]),
  ]) {
    const f = structuredClone(feature);
    change(f);
    assert.equal((await send(f)).status, 502);
  }
});

import { decodeDigipin, digipinInput } from "../src/map/digipin.ts";
import { addressPlan, normalizeAddress } from "../src/map/address.ts";

test("India Post reference examples decode locally in longitude, latitude order", async () => {
  // https://github.com/INDIAPOST-gov/digipin README and technical document p. 8 (Dak Bhawan).
  assert.deepEqual(decodeDigipin("4P3JK852C9"), [77.594584, 12.971601]);
  for (const [code, lon, lat] of [
    ["4T396F42L7", 80.20264269, 13.11179621],
    ["39J49LL8T4", 77.213033, 28.622788],
  ]) {
    const [x, y] = decodeDigipin(code);
    assert.ok(Math.max(Math.abs(lon - x), Math.abs(lat - y)) <= 18 / 4 ** 10 + 0.0000005);
  }
  assert.deepEqual(digipinInput("DIGIPIN: 39j 49l l8t4").point, [77.213049, 28.622793]);
  assert.deepEqual(digipinInput("39J-49L-L8T4").point, decodeDigipin("39J49LL8T4"));
  assert.equal(digipinInput("234 567"), null);
  for (const bad of ["39J49LL8T0", "39J49LL8T", "39J49LL8T45", "39J49LL8T!"])
    assert.equal(decodeDigipin(bad), null);
  for (const text of ["39J49LL8T4", "39J49LL8T0", "DIGIPIN bad"]) {
    const response = await run({ ...search, text }, null, {
      reserve: () => assert.fail("provider admission"),
    });
    assert.equal(response.status, 400);
  }
});

test("common number, street, society, village and PIN variants normalize consistently", () => {
  assert.equal(
    normalizeAddress("S.No. ४५ / २ ; Sample C.H.S., Poona - PIN: ४११ ०४५"),
    "Survey 45/2, Sample housing society, pune 411045",
  );
  assert.equal(
    normalizeAddress("Nr. Main Rd., Vill. Elm, Tal. Maple, Dist. Bangalore"),
    "near Main road, village Elm, taluka Maple, district bengaluru",
  );
  for (const [input, kind, number] of [
    ["H.No. 12A", "house", "12a"],
    ["Plot no: B-42", "plot", "b-42"],
    ["Sy No 1/3", "survey", "1/3"],
    ["C.T.S. 54", "cts", "54"],
    ["Gat No. 9", "gat", "9"],
  ])
    assert.deepEqual(addressPlan(input).numbers, [{ kind, number }]);
});
test("only complete high confidence buildings establish exact numbered addresses", async () => {
  const building = place("House 12A", "Pune", {
    result_type: "building",
    street: "Example Road",
    housenumber: "12A",
    postcode: "411045",
    country_code: "in",
    rank: { confidence_building_level: 1, match_type: "full_match" },
  });
  const q = "H.No. 12A, Example Rd., Pune 411-045";
  assert.equal((await lookup(q, [building]))[0].precision, "address");
  for (const conflict of [
    { housenumber: "12A/2" },
    { city: "Mumbai" },
    { postcode: "411001" },
    { result_type: "street" },
    { rank: { confidence: 1, match_type: "match_by_street" } },
    { rank: { confidence: 0.4, match_type: "full_match" } },
  ])
    assert.deepEqual(await lookup(q, [{ ...building, ...conflict }]), []);
  for (const name of ["Survey 12A", "Plot 12A"]) {
    assert.deepEqual(await lookup(name + ", Pune", [building]), []);
    assert.equal(
      (await lookup(name + ", Pune", [{ ...building, name, housenumber: null }]))[0].precision,
      "address",
    );
  }
});
test("area and landmark precision, PIN evidence and exclusion of unrelated facilities", async () => {
  const area = place("Sampleton", "Pune", { result_type: "suburb", postcode: "411045", country_code: "in" });
  assert.equal((await lookup("Vill. Sampleton, Dist. Pune", [area]))[0].precision, "area");
  assert.equal((await lookup("Opp. Sample Museum, Pune", [place("Sample Museum")]))[0].precision, "nearby");
  assert.deepEqual(await lookup("Sample CHS Pune", [place("Sample Hospital")]), []);
  assert.equal(
    (await lookup("Sample CHS Pune", [place("Sample Housing Society")]))[0].name,
    "Sample Housing Society",
  );
  const postal = { ...area, name: "411045", result_type: "postcode" };
  const hits = await lookup("PIN code 411 045", [
    area,
    postal,
    { ...postal, country_code: "us" },
    { ...postal, postcode: "411001" },
  ]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].precision, "area");
  assert.equal(hits[0].approximate, true);
});
test("survey fallback is explicit, bounded, labelled and admitted per attempt", async () => {
  const text = "Survey No. 99999/88, Synthetic Test CHS, Baner, Pune 411045";
  for (const [action, limit] of [
    ["autocomplete", 3],
    ["search", 2],
    ["search", 3],
  ]) {
    const calls = [];
    let reservations = 0;
    const response = await run(
      { action, text },
      (url) => {
        calls.push(url.searchParams.get("text"));
        return Response.json({
          results: [
            place("Baner", "Pune", { result_type: "suburb", postcode: "411045" }),
            place("Baner Clinic", "Pune", { result_type: "amenity", postcode: "411045" }),
          ],
        });
      },
      { reserve: () => (++reservations <= limit ? () => {} : null) },
    );
    assert.deepEqual(
      calls,
      [
        "Survey 99999/88, Synthetic Test housing society, Baner, Pune 411045",
        "Synthetic Test housing society, Baner, Pune 411045",
        "Baner, Pune 411045",
      ].slice(0, action === "autocomplete" ? 1 : limit),
    );
    if (action === "autocomplete") assert.deepEqual((await response.json()).results, []);
    else if (limit === 2) assert.equal(response.status, 429);
    else
      assert.deepEqual(
        (await response.json()).results.map((r) => [r.name, r.precision, r.approximate]),
        [["Baner", "area", true]],
      );
  }
});

test("unpunctuated and incomplete address queries broaden only on component boundaries", async () => {
  assert.deepEqual(addressPlan("Flat 8 Sample CHS Example Park Poona 411045").broader, [
    "Sample housing society Example Park pune 411045",
    "Example Park pune 411045",
  ]);
  assert.deepEqual(addressPlan("Plot 32, Sample Colony, Example City, 411045").broader, [
    "Sample Colony, Example City, 411045",
    "Example City 411045",
  ]);
  assert.deepEqual(
    await lookup("Plot 32", [
      place("Plot 32", "Pune", {
        result_type: "building",
        rank: { match_type: "full_match", confidence: 1 },
      }),
    ]),
    [],
  );
  assert.equal(digipinInput("39J49LL8T!").point, null);
  assert.equal(digipinInput("39J49LL8T45").point, null);
});


test("Sr. No. shorthand preserves the full address and safely broadens to a locality", async () => {
  const text = "Sr. No. 9999/5 Sample Nagar Demo Wasti Sampleton Pune 39";
  const plan = addressPlan(text);
  assert.equal(plan.text, "Survey 9999/5 Sample Nagar Demo Wasti Sampleton Pune 39");
  assert.deepEqual(plan.numbers, [{ kind: "survey", number: "9999/5" }]);
  assert.equal(plan.pin, undefined);
  assert.deepEqual(plan.broader, ["Sample Nagar Demo Wasti Sampleton Pune", "Sampleton Pune"]);
  const mapped = place("Sampleton", "Pune", { result_type: "suburb", country_code: "in" });
  const unrelated = place("Sampleton", "Delhi", { result_type: "suburb" });
  const building = place("Sampleton", "Pune", { result_type: "building" });
  const calls = [];
  let reservations = 0;
  const response = await run({ action: "search", text }, (url) => {
    calls.push(url.searchParams.get("text"));
    assert.equal(url.searchParams.has("filter"), false);
    return Response.json({ results: [mapped, unrelated, building] });
  }, { reserve: () => { reservations++; return () => {}; } });
  assert.deepEqual(calls, [plan.text, ...plan.broader]);
  assert.equal(reservations, 3);
  assert.deepEqual((await response.json()).results.map(({name, precision, approximate}) => [name,precision,approximate]),
    [["Sampleton", "area", true]]);
  assert.deepEqual(await lookup(text, [mapped, building]), []);
  // Full PIN is never shortened; an ordinary worldwide address is not given
  // an invented Indian postcode.
  assert.equal(addressPlan("Plot 7 Sample Nagar Pune 411039").shortSuffix, false);
  assert.equal(addressPlan("House 7 Example Road London 39").shortSuffix, false);
});
test("missing named wasti offers only a verified parent area on submitted search", async () => {
  const query = "Example Wasti Bhosari Pune";
  const mapped = { name: "Bhosari", formatted: "Bhosari, Pimpri-Chinchwad, MH, India", result_type: "suburb", city: "Pimpri-Chinchwad", suburb: "Bhosari", state_code: "MH", country_code: "in", county: "Haveli Subdistrict", lat: 18.62, lon: 73.85, rank: {confidence: 1, match_type: "full_match"} };
  assert.deepEqual(addressPlan(query).broader,["Bhosari Pune"]);
  assert.deepEqual((await lookup("Bhosari Pune",[mapped])).map(p=>[p.name,p.precision,p.approximate]),[["Bhosari","area",true]]);
  assert.deepEqual(await lookup("Bhosari Pune",[{...mapped,state_code:"DL"}]),[]);
  for (const action of ["search","autocomplete"]) {
    const calls=[];
    const response=await run({action,text:query},url=>{
      const text=url.searchParams.get("text");calls.push(text);
      return Response.json({results:text===query?[]:[mapped,{...mapped,result_type:"building"}]});
    });
    const results=(await response.json()).results;
    assert.deepEqual(calls,action==="search"?[query,"Bhosari Pune"]:[query]);
    assert.deepEqual(results.map(p=>[p.name,p.precision,p.approximate]),action==="search"?[["Bhosari","area",true]]:[]);
  }
});
test("worldwide parent fallback keeps all geographic qualifiers and rejects an unrelated city or building",async()=>{
  for(const [query,parent,city,region,country,country_code] of [
    ["Missing Quarter, Brooklyn, New York, USA","Brooklyn","New York","New York","United States of America","us"],
    ["Missing Quartier, Lyon, France","Lyon","Lyon","Auvergne-Rhône-Alpes","France","fr"],
    ["Missing Barrio, Córdoba, Argentina","Córdoba","Córdoba","Córdoba","Argentina","ar"],
    ["Missing Estate, Sydney, Australia","Sydney","Sydney","New South Wales","Australia","au"],
    ["未登録地区, 渋谷, 日本","渋谷","渋谷","東京","日本","jp"],
  ]){
    const tail=query.split(", ").slice(1).join(", ");
    assert.deepEqual(addressPlan(query).broader,[tail]);
    const mapped={name:parent,formatted:[parent,city,region,country].join(", "),city,state:region,country,country_code,result_type:"city",lat:18.52,lon:73.85,rank:{confidence:1,match_type:"full_match"}};
    for(const action of ["search","autocomplete"]){
      const calls=[];const res=await run({text:query,action},url=>{
        assert.equal(url.searchParams.get("bias"),"countrycode:none");
        const text=url.searchParams.get("text");calls.push(text);
        return Response.json({results:text===query?[]:[mapped,{...mapped,result_type:"building"},{...mapped,country:"Other",country_code:"zz"}]});
      });
      assert.deepEqual(calls,action==="search"?[query,tail]:[query]);
      assert.deepEqual((await res.json()).results.map(p=>[p.name,p.precision,p.approximate]),action==="search"?[[parent,"area",true]]:[]);
    }
  }
});
test("Tokyo administrative context validates a real name without accepting another Minato",async()=>{
  const tower={name:"Tokyo Tower",formatted:"Tokyo Tower Street, Minato, Japan",city:"Minato",country:"Japan",country_code:"jp",result_type:"amenity",lat:35.6584491,lon:139.745536,rank:{confidence:1,match_type:"full_match"}};
  assert.equal((await lookup("Tokyo Tower Tokyo",[tower]))[0]?.name,"Tokyo Tower");
  assert.deepEqual(await lookup("Tokyo Tower Tokyo",[{...tower,lat:34.6,lon:135.4}]),[]);
});
test("identically written but distant place matches are not silently discarded", async () => {
  const first = place("Atlas Books", "Example City", { lat: 18.52, lon: 73.85 });
  const second = { ...first, lat: 18.65 };
  const matches = await lookup("Atlas Books", [first, second, {...first, lat: 18.52001}]);
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map((p) => p.point), [[73.85,18.52],[73.85,18.65]]);
});

const nearby = { action: "nearby", category: "Cafés", center: from, radius: 1000 };
const collection = (features) => Response.json({ type: "FeatureCollection", features });
function venue(name, coordinates, extra = {}) {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates },
    properties: {
      name,
      formatted: name + ", Sample Road, Pune",
      categories: ["catering.cafe.coffee"],
      raw: "hidden",
      ...extra,
    },
  };
}
test("nearby validates strict inputs and configuration before shared quota admission", async () => {
  let calls = 0;
  const options = {
    reserve: () => {
      calls++;
      return () => {};
    },
  };
  for (const change of [
    { category: "catering.cafe" },
    { category: "__proto__" },
    { center: [181, 0] },
    { center: [0, 86] },
    { center: [1, 2, 3] },
    { center: ["73", 18] },
    { radius: 1001 },
    { radius: "500" },
    { limit: 21 },
  ]) {
    assert.equal((await run({ ...nearby, ...change }, null, options)).status, 400);
  }
  assert.equal((await run(nearby, null, { ...options, key: "" })).status, 503);
  assert.equal(calls, 0);
  assert.equal((await run(nearby, null, { reserve: () => null })).status, 429);
});
test("nearby uses a single capped request, filters invalid features, strips metadata and sorts by distance", async () => {
  let calls = 0,
    admitted = 0;
  const response = await run(
    nearby,
    (url, opts) => {
      calls++;
      assert.equal(url.pathname, "/v2/places");
      assert.equal(url.searchParams.get("limit"), "20");
      assert.equal(url.searchParams.get("categories"), "catering.cafe");
      assert.equal(url.searchParams.get("filter"), "circle:73.85,18.52,1000");
      assert.equal(url.searchParams.get("bias"), "proximity:73.85,18.52");
      assert.equal(opts.cache, "no-store");
      return collection([
        venue("Far", [73.85, 18.525], { place_id: "one" }),
        venue("Near", [73.85, 18.521], { distance: 9999 }),
        venue("Alias", from, { place_id: "one" }),
        venue("near", [73.85, 18.52101]),
        venue("", from),
        venue("Outside", [73.85, 18.54]),
        venue("Wrong", from, { categories: ["catering.cafeteria"] }),
        venue("Bad", [NaN, 0]),
      ]);
    },
    {
      reserve: (routing) => {
        assert.equal(routing, false);
        admitted++;
        return () => {};
      },
    },
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await response.json(), {
    results: [
      { name: "Near", point: [73.85, 18.521], address: "Sample Road, Pune", distance: 111 },
      { name: "Far", point: [73.85, 18.525], address: "Sample Road, Pune", distance: 556 },
    ],
  });
  assert.deepEqual([calls, admitted], [1, 1]);
});
test("nearby distinguishes empty, oversized, invalid and rate limited responses", async () => {
  assert.deepEqual(await (await run(nearby, () => collection([]))).json(), { results: [] });
  assert.equal((await run(nearby, () => collection(Array(21).fill(venue("Place", from))))).status, 502);
  assert.equal((await run(nearby, () => Response.json({}))).status, 502);
  assert.equal((await run(nearby, () => new Response(null, { status: 429 }))).status, 429);
});
test("nearby cancellation propagates to provider and prevents pre-aborted reservations", async () => {
  for (const pre of [true, false]) {
    const controller = new AbortController();
    const req = new Request(origin + "/api/navigation", {
      method: "POST",
      signal: controller.signal,
      headers: { host: "localhost:3000", origin, "content-type": "application/json" },
      body: JSON.stringify(nearby),
    });
    let reservations = 0,
      aborted = false;
    if (pre) controller.abort();
    const reply = await navigate(
      req,
      "test",
      () => {
        reservations++;
        return () => {};
      },
      (_, opts) => {
        controller.abort();
        aborted = opts.signal.aborted;
        return collection([venue("Stale", from)]);
      },
    );
    assert.equal(reply.status, 502);
    assert.equal(reservations, pre ? 0 : 1);
    assert.equal(aborted, !pre);
  }
});

test("async admission and settlement fail closed before returning a route", async () => {
  let calls = 0;
  const transport = async () => {
    calls++;
    return Response.json({
      features: [{ geometry, properties: { mode: "walk", time: 120, distance: 3350, distance_units: "meters" } }],
    });
  };
  const failure = async () => { throw Error("private binding failure"); };
  for (const [reserve, expected] of [[failure, 503], [async () => null, 429], [async () => undefined, 503]]) {
    assert.equal((await run(route, transport, { reserve })).status, expected);
  }
  assert.equal(calls, 0);
  const result = await run(route, transport, { reserve: async () => failure });
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), {});
  assert.equal(calls, 1);
});

test("cancellation during admission and invalid geometry never release a route hold", async () => {
  let calls = 0, settled = 0;
  const stop = new AbortController();
  const transport = async () => {
    calls++;
    return Response.json({
      features: [{ geometry, properties: { mode: "walk", time: 120, distance: 1, distance_units: "meters" } }],
    });
  };
  const req = new Request(origin + "/api/navigation", {
    method: "POST", body: JSON.stringify(route), signal: stop.signal,
    headers: { host: "localhost:3000", origin, "content-type": "application/json" },
  });
  const reserve = async () => () => settled++;
  await navigate(req, "test", async () => { stop.abort(); return reserve(); }, transport);
  assert.equal(calls, 0);
  assert.equal((await run(route, transport, { reserve })).status, 502);
  assert.equal(calls, 1);
  assert.equal(settled, 0);
});

test("autocomplete accepts literal name prefixes without weakening submitted matches", async () => {
  for (const [name, city, prefixes] of [
    ["Pune Railway Station", "Pune", ["Pune R", "Pune Rai", "Pune Railway", "Pune Railway St"]],
    ["San Francisco International Airport", "San Francisco", ["San Fr", "San Francisco Int"]],
    ["Berlin Central Station", "Berlin", ["Berlin Cent", "Berlin Central"]],
    ["Musée du Louvre", "Paris", ["Musee du L"]],
    ["पुणे रेल्वे स्टेशन", "पुणे", ["पुणे रेल्वे"]],
  ]) {
    for (const text of prefixes) {
      assert.equal((await lookup(text, [place(name, city)]))[0]?.name, name, text);
    }
  }
  assert.deepEqual(await lookup("Pune Rai", [place("Pune Railway Station")], "search"), []);
  assert.deepEqual(await lookup("Pune Rai", [place("Mumbai Central Station", "Pune")]), []);
  assert.deepEqual(await lookup("Landge Wasti, Bhosari Pune", [
    place("Landge Wasti", "Sangli", { result_type: "suburb" }),
    place("Bhosari", "Pune", { result_type: "suburb" }),
  ]), []);
});

test("independent city evidence outranks distant namesakes and partial locality stays relevant", async () => {
  const real = place("Sydney Opera House", "Sydney");
  for (const text of ["Sydney Opera", "Sydney Opera H", "Sydney Opera House"]) {
    const results = await lookup(text, [
      place("Sydney Opera", "Phnom Penh"),
      place("Sydney Opera House", "Beijing", { lat: 39 }),
      real,
    ]);
    assert.equal(results[0]?.address, "Sydney", text);
  }
  for (const text of ["Eiffel Tower P", "Eiffel Tower Pa", "Eiffel Tower Par"]) {
    const results = await lookup(text, [
      place("Eiffel Tower Park", "Memphis"),
      place("Eiffel Tower", "Paris"),
      place("Eiffel Tower", "Las Vegas"),
    ]);
    assert.equal(results[0]?.address, "Paris", text);
    assert.ok(!results.some(p => p.address === "Las Vegas"));
  }
});

test("pasted numbered streets prioritize the verified building and never guess missing numbers", async () => {
  const address = place("350 5th Avenue", "New York", {
    result_type: "building", street: "5th Avenue", housenumber: "350",
    rank: { confidence_building_level: 1, match_type: "full_match" },
  });
  const business = { ...address, name: "Example Shop", result_type: "amenity" };
  const text = "350 Fifth Avenue, New York";
  const response = await run({ text, action: "autocomplete" }, url => {
    assert.equal(url.searchParams.get("text"), "350 5th Avenue, New York");
    return Response.json({ results: [business, address] });
  });
  const { results } = await response.json();
  assert.equal(results[0]?.precision, "address");
  assert.equal(results[0].name, address.name);
  const partial = await lookup("350 Fifth Avenue, New Yo", [address]);
  assert.equal(partial[0]?.approximate, true);
  assert.equal(partial[0]?.precision, undefined);
  for (const invalid of ["351 Fifth Avenue, New York", "350 Fourth Avenue, New York", "350 Fifth Avenue, Delhi"])
    assert.deepEqual(await lookup(invalid, [business, address]), []);
});

test("one admission ranks beyond six, validates the envelope and bounds visible suggestions", async () => {
  const rows = Array.from({length: 12}, (_, i) =>
    place("Springfield", "City " + i, { lat: i, rank: { confidence: i / 12 } }));
  let reservations = 0;
  const body = { action: "autocomplete", text: "Springfield" };
  const response = await run(body, url => {
    assert.equal(url.searchParams.get("limit"), "12");
    assert.equal(url.searchParams.get("bias"), "countrycode:none");
    return Response.json({ results: rows });
  }, { reserve: () => { reservations++; return () => {}; } });
  assert.equal(reservations, 1);
  const { results } = await response.json();
  assert.equal(results.length, 6);
  assert.equal(results[0].address, "City 11");
  assert.equal((await run(body, () => Response.json({results: [...rows, rows[0]]}))).status, 502);
  assert.equal((await run(body, null, {reserve: () => null})).status, 429);
});
