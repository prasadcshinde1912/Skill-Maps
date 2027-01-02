import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assess, choices, evidenceConfidence, indexWays, samePath } from "../src/comfort/quality.ts";
import { readReports, report, clearReports } from "../src/comfort/reports.ts";
import { checkedExtract, regionFor } from "../src/comfort/regions.ts";
import { navigate } from "../src/map/navigation.ts";

const extract = JSON.parse(readFileSync("public/comfort/pune-20261230.json"));
const index = indexWays(extract);
const route = (line, time = 60) => ({
  geometry: { type: "MultiLineString", coordinates: [line] },
  time,
  distance: 1000,
});
const road = (id) => extract.ways.find((w) => w.id === id);
const evaluate = (way) => assess(route(way.line), "drive", index);

test("Pune snapshot retains actual OSM material and independent smoothness tags", () => {
  assert.equal(extract.credit, "© OpenStreetMap contributors");
  assert.match(extract.license, /odbl/);
  assert.equal(extract.snapshot.slice(0, 10), regionFor(route(road(22841893).line)).date);
  assert.equal(road(22841893).surface, "asphalt");
  assert.equal(road(22841893).smoothness, "intermediate");
  assert.ok(evaluate(road(22841893)).coverage > 0.95);
  assert.ok(evaluate(road(60981989)).score < evaluate(road(22841893)).score);
  const abroad = route([
    [2.32, 48.8],
    [2.33, 48.8],
  ]);
  assert.equal(regionFor(abroad), undefined);
  assert.equal(assess(abroad, "walk", index).score, null);
});
test("unknown, parallel, crossing and mismatched ways cannot become smooth", () => {
  const way = {
    id: 1,
    highway: "secondary",
    surface: "asphalt",
    line: [
      [0, 0],
      [0.01, 0],
    ],
  };
  const path = route(way.line);
  const inspect = (ways, mode = "drive") => assess(path, mode, indexWays({ ways }));
  assert.ok(inspect([way]).surface > 0.99);
  assert.equal(inspect([way]).score, null);
  const known = { ...way, smoothness: "excellent" };
  assert.equal(
    inspect([
      known,
      {
        ...known,
        id: 2,
        line: [
          [0, 0.00001],
          [0.01, 0.00001],
        ],
      },
    ]).coverage,
    0,
  );
  assert.equal(
    inspect([
      {
        ...known,
        line: [
          [0.005, -0.01],
          [0.005, 0.01],
        ],
      },
    ]).coverage,
    0,
  );
  assert.equal(inspect([{ ...known, highway: "footway" }]).coverage, 0);
  assert.equal(inspect([{ ...known, smoothness: "unrecognized" }]).score, null);
  assert.equal(assess({ ...path, distance: 100001 }, "walk", index).limited, true);
});
test("coverage uses geometry length, not vertex count or unlabeled road material", () => {
  const line = [
    [0, 0],
    [0.0001, 0],
    [0.0002, 0],
    [0.0003, 0],
    [0.005, 0],
    [0.01, 0],
  ];
  const partial = assess(
    route(line),
    "bicycle",
    indexWays({ ways: [{ id: 1, line: line.slice(0, 5), smoothness: "bad" }] }),
  );
  assert.ok(Math.abs(partial.coverage - 0.5) < 0.02);
  assert.equal(partial.score, 3);
});
test("ETA, comfort and tradeoff can select three different synthetic candidates only with comparable evidence", () => {
  const candidate = (time, score, coverage = 1) => ({
    route: route(
      [
        [0, 0],
        [time / 100, 0],
      ],
      time,
    ),
    quality: { score, coverage },
  });
  const a = candidate(100, 3),
    b = candidate(150, 0),
    c = candidate(110, 1);
  assert.deepEqual(choices([b, a, c]), { fastest: a, smoothest: b, balanced: c });
  assert.deepEqual(choices([a]), { fastest: a });
  assert.deepEqual(choices([a, candidate(120, null, 0)]), { fastest: a });
  assert.deepEqual(choices([a, candidate(120, 0, 0.5)]), { fastest: a });
  assert.ok(samePath(a.route, { ...a.route, time: 20 }));
  assert.ok(!samePath(a.route, c.route));
});
test("report profiles stay separate, bounded and local with expiry and removal", () => {
  const entries = new Map();
  const store = {
    getItem: (k) => entries.get(k),
    setItem: (k, v) => entries.set(k, v),
    removeItem: (k) => entries.delete(k),
  };
  const t = 86400000;
  report(store, "A", 1, "Rough road", t);
  report(store, "A", 1, "Pothole", t);
  assert.deepEqual(readReports(store, "A", t), [{ way: 1, at: t, issue: "Pothole" }]);
  assert.deepEqual(readReports(store, "B", t), []);
  assert.deepEqual(readReports(store, "A", t + 30 * 86400000), []);
  report(store, "A", 1, null, t);
  assert.equal(entries.size, 0);
  for (let i = 1; i <= 40; i++) report(store, "B", i, "Pothole", t);
  assert.throws(() => report(store, "B", 41, "Pothole", t));
  clearReports(store, "B");
  assert.equal(entries.size, 0);
});
test("each supported optimization reuses the shared admission and settlement path", async () => {
  const from = [73.85, 18.52],
    to = [73.86, 18.52];
  let admitted = 0,
    settled = 0,
    calls = 0;
  async function run(mode, optimization, allow = true) {
    const req = new Request("https://map.invalid/api/navigation", {
      method: "POST",
      headers: { origin: "https://map.invalid", host: "map.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, action: "route", mode, optimization }),
    });
    return navigate(
      req,
      "mock",
      (routing) => {
        assert.ok(routing);
        admitted++;
        return allow
          ? () => {
              settled++;
            }
          : null;
      },
      async (url) => {
        calls++;
        assert.equal(url.searchParams.get("type"), optimization);
        return Response.json({
          features: [
            { geometry: route([from, to]).geometry, properties: { distance: 1100, time: 300, mode } },
          ],
        });
      },
    );
  }
  for (const mode of ["walk", "drive", "bicycle"]) assert.equal((await run(mode, "short")).status, 200);
  assert.equal((await run("drive", "less_maneuvers")).status, 200);
  assert.equal((await run("walk", "less_maneuvers")).status, 400);
  assert.equal((await run("drive", "smoothest")).status, 400);
  assert.equal((await run("drive", "short", false)).status, 429);
  assert.deepEqual([admitted, calls, settled], [5, 4, 4]);
});

test("snapshot rejects mismatched dates, duplicate ways and invalid geometry", () => {
  const date = extract.snapshot.slice(0, 10);
  assert.equal(checkedExtract(extract, date), extract);
  assert.throws(() => checkedExtract(extract, "2000-01-01"));
  const way = extract.ways[0];
  assert.throws(() => checkedExtract({ ...extract, ways: [way, way] }, date));
  assert.throws(() =>
    checkedExtract(
      {
        ...extract,
        ways: [
          {
            ...way,
            line: [
              [91, 88],
              [92, 88],
            ],
          },
        ],
      },
      date,
    ),
  );
});

test("reports store only the UTC day and never accept arbitrary payloads", () => {
  let raw = null;
  const storage = {
    getItem: () => raw,
    setItem: (_, value) => {
      raw = value;
    },
  };
  report(storage, "A", 2, "Pothole", 86400123);
  assert.deepEqual(JSON.parse(raw), [{ way: 2, issue: "Pothole", at: 86400000 }]);
  assert.throws(() => report(storage, "A", 2, "contact"));
  raw = JSON.stringify([{ issue: "injected", way: 2, at: 0 }]);
  assert.deepEqual(readReports(storage, "A", 123), []);
});

test("Balanced favors faster ETA at equal cost and excludes unknown coverage", () => {
  const a = { route: route([], 100), quality: { coverage: 0.6, score: 2 } };
  const b = { route: route([], 110), quality: { coverage: 0.8, score: 1 } };
  assert.equal(choices([b, a]).balanced, a);
  assert.equal(choices([b, a]).smoothest, b);
  assert.equal(choices([a, { ...b, quality: { coverage: 0, score: null } }]).balanced, undefined);
});

test("road evidence distinguishes ambiguous and matched but unrated sections", () => {
  const line = [[0, 0], [0.01, 0]];
  const rated = {id: 1, highway: "secondary", smoothness: "good", line};
  const ambiguous = assess(route(line), "drive", indexWays({ways: [
    rated, {...rated, id: 2, line: [[0, 0.00001], [0.01, 0.00001]]},
  ]}));
  assert.equal(ambiguous.ambiguous, 1);
  assert.equal(ambiguous.matched, 0);
  assert.equal(ambiguous.ratedMetres, 0);
  const material = assess(route(line), "drive", indexWays({ways: [
    {...rated, smoothness: null, surface: "asphalt"},
  ]}));
  assert.equal(material.ambiguous, 0);
  assert.equal(material.matched, 1);
  assert.equal(material.coverage, 0);
  assert.equal(material.score, null);
  const undersized = route([[0, 0], [2, 0]]);
  assert.equal(assess(undersized, "drive", indexWays({ways: [rated]})).limited, true);
  const wrapped = route([[179.99, 0], [-179.99, 0]]);
  assert.equal(assess(wrapped, "drive", indexWays({ways: [rated]})).matched, 0);
});

test("sparse segments intersect the Pune coverage instead of relying on vertices", () => {
  assert.equal(regionFor(route([[73.68, 18.52], [74.04, 18.52]])).name, "Pune");
  assert.equal(regionFor(route([[73.68, 18.8], [74.04, 18.8]])), undefined);
  assert.equal(regionFor(route([[179, 18.52], [-179, 18.52]])), undefined);
});

test("confidence depends on rated edit dates and snapshot age, not material-only ways", () => {
  const rated = {id: 1, highway: "secondary", smoothness: "good", edited: "2026-11-01", line: [[0, 0], [0.009, 0]]};
  const material = {id: 2, highway: "secondary", surface: "asphalt", edited: "2000-01-01", line: [[0.009, 0], [0.01, 0]]};
  const options = (road) => assess(route([[0, 0], [0.01, 0]]), "drive", indexWays({ways: [road, material]}));
  const now = Date.parse("2027-01-01");
  assert.equal(evidenceConfidence(options(rated), now, "2026-12-30"), "moderate");
  assert.equal(evidenceConfidence(options({...rated, edited: "2000-01-01"}), now, "2026-12-30"), "low");
  assert.equal(evidenceConfidence(options(rated), now, "2000-01-01"), "low");
});
