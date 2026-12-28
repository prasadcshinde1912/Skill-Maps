import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { planTransit as plan, ranked, walking } from "../src/transit/planner.ts";
import { version, pune, busFare, autoFare } from "../src/transit/pune.ts";
import { regionFor, scheduleCache } from "../src/transit/registry.ts";
import { contains, money, regionTime } from "../src/transit/provider.ts";
const planTransit = (...args) => plan(pune, ...args);
const load = (mode) => {
  const file = ".private/transit/" + mode + "-" + version.slice(0, 8) + ".json";
  return existsSync(file) ? JSON.parse(readFileSync(file)) : undefined;
};
const local = (available) => ({ skip: available ? false : "Optional private Pune fixture absent" });
const bus = load("bus"),
  metro = load("metro");
const clock = (time, date = "2026-12-28") => Date.parse(date + "T" + time + "Z") / 1000;
const bhosari = [73.851646, 18.624249],
  station = [73.87241, 18.52976],
  sassoon = [73.872667, 18.52647];
test("pinned feeds have complete, ordered and bounded patterns", local(bus && metro), () => {
  for (const [feed, n, count] of [
    [bus, 689, 9738],
    [metro, 6, 1602],
  ]) {
    assert.equal(feed.version, version);
    assert.equal(feed.patterns.length, n);
    let trips = 0;
    for (const p of feed.patterns) {
      assert.ok(p.stops.every((i) => feed.stations[i]?.[0]));
      assert.equal(p.stops.length, p.offsets.length);
      assert.ok(p.offsets.every((s, i) => !i || s >= p.offsets[i - 1]));
      assert.ok(!p.metres.length || p.metres.length === p.stops.length);
      for (const service of Object.values(p.services)) trips += service.length;
    }
    assert.equal(trips, count);
  }
});
test("Bhosari to Pune Railway Station and Sassoon Road uses real direct trip orders", local(bus), () => {
  for (const destination of [station, sassoon]) {
    const start = clock("08:00");
    const choices = ranked(planTransit(bus, bhosari, destination, start).journeys, false);
    for (const line of ["315", "357"]) {
      const j = choices.find((j) => j.legs.length === 1 && j.legs[0].pattern.line === line);
      assert.ok(j, line);
      const leg = j.legs[0];
      assert.ok(leg.board < leg.exit);
      assert.match(bus.stations[leg.pattern.stops[leg.board]][0], /Bhosari/);
      assert.equal(leg.depart.time, clock("08:05"));
      assert.equal(j.seconds, leg.arrival - start + walking(j.finish));
      if (destination === sassoon) {
        assert.equal(bus.stations[leg.pattern.stops[leg.exit]][0], "Pune Station Sassoon Road");
        assert.equal(j.fare, line === "315" ? null : 40);
      }
    }
    assert.ok(choices.some((j) => j.legs.length === 2));
  }
});
test("metro service masks, cross-platform interchange, headways and operator fares", local(metro), () => {
  for (const [date, mask] of [
    ["2026-12-28", "0111110"],
    ["2027-01-02", "0000001"],
    ["2027-01-03", "1000000"],
  ]) {
    const start = clock("08:00", date);
    const best = ranked(planTransit(metro, [73.80329, 18.62932], station, start).journeys, false)[0];
    assert.equal(best.fare, 30);
    assert.deepEqual(
      best.legs.map((l) => l.pattern.line),
      ["Purple Line", "Aqua Line"],
    );
    assert.ok(best.legs[1].depart.time - best.legs[0].arrival >= 300);
    assert.ok(best.legs.every((l) => l.depart.days === mask));
  }
  const pink = ranked(planTransit(metro, [73.6882, 18.5779], station, clock("08:00")).journeys, false)[0];
  assert.equal(pink.legs[0].depart.gap, 300);
  assert.equal(pink.fare, 72);
});
test("expiry, previous-day GTFS hours, absent fares and unreachable points", () => {
  const fixture = {
    version,
    mode: "metro",
    start: "2026-11-14",
    end: "2027-05-13",
    transfers: {},
    fares: {},
    stations: [
      ["A", bhosari, "a"],
      ["B", station, "b"],
    ],
    patterns: [
      {
        line: "Test",
        agency: "test",
        stops: [0, 1],
        offsets: [0, 600],
        metres: [],
        services: { 1000000: [[87000]] },
      },
    ],
  };
  assert.ok(planTransit(fixture, bhosari, station, clock("08:00", "2027-05-14")).expired);
  assert.deepEqual(planTransit(fixture, [0, 0], station, clock("09:00")).journeys, []);
  const result = planTransit(fixture, bhosari, station, clock("00:05")).journeys[0];
  assert.equal(result.seconds, 900);
  assert.equal(result.fare, null);
  assert.equal(planTransit(fixture, station, bhosari, clock("00:05")).journeys.length, 0);
});
test("meter threshold, IST night window, fare uncertainty and ranking", () => {
  assert.equal(autoFare(500, clock("05:00")), 30);
  assert.equal(autoFare(2000, clock("00:00")), 50);
  assert.equal(autoFare(2000, clock("04:59")), 50);
  assert.equal(autoFare(2000, clock("23:59")), 40);
  assert.equal(contains(pune.taxi.bounds, [0, 0]), false);
  assert.deepEqual([null, 5000, 5001, 15000, 20000, 20001].map(busFare), [null, 10, 20, 30, 40, null]);
  const choices = [
    { mode: "auto", seconds: 300, fare: 80, legs: [] },
    { mode: "metro", seconds: 600, fare: null, legs: [] },
    { mode: "bus", seconds: 900, fare: 20, legs: [] },
  ];
  assert.equal(ranked(choices, false)[0].mode, "auto");
  assert.deepEqual(
    ranked(choices, true).map((j) => j.mode),
    ["bus", "auto", "metro"],
  );
});

const port = [24.955786, 60.167248],
  island = [24.98389, 60.149269];
const hsl = regionFor(port, island);
test("two endpoints select one licensed region, local clock and currency", () => {
  assert.equal(hsl.id, "fi-hsl");
  assert.equal(regionFor(station, bhosari), pune);
  assert.equal(regionFor(station, island), undefined);
  assert.equal(regionFor([0, 0], [1, 1]), undefined);
  const instant = new Date("2026-12-28T02:30Z");
  assert.equal(regionTime(pune, instant), "2026-12-28T08:00");
  assert.equal(regionTime(hsl, instant), "2026-12-28T04:30");
  assert.equal(regionTime(hsl, new Date("2026-07-01T12:00Z")), "2026-07-01T15:00");
  assert.match(money(hsl, 3.3), /€/);
  assert.match(money(pune, 40), /₹/);
  assert.equal(hsl.taxi, undefined);
  assert.equal(hsl.realtime[0].status, "catalog-only");
});
test("HSL licensed extract serves all five modes, date exceptions and 2027 price boundary", () => {
  const lines = { bus: "20", tram: "4", train: "A", metro: "M2", ferry: "19" };
  for (const source of hsl.schedules) {
    const feed = JSON.parse(readFileSync("public/transit/" + source.file));
    const p = feed.patterns.slice().sort((a, b) => b.stops.length - a.stops.length)[0];
    const from = feed.stations[p.stops[0]][1],
      to = feed.stations[p.stops.at(-1)][1];
    const j = ranked(plan(hsl, feed, from, to, clock("08:00")).journeys, false)[0];
    assert.equal(j.legs[0].pattern.line, lines[source.mode]);
    assert.equal(j.fare, source.mode === "metro" ? 4.5 : 3.3);
    assert.ok(j.legs[0].depart.days.startsWith("#"));
    assert.throws(() => plan(pune, feed, from, to, clock("08:00")));
    if (source.mode === "ferry") {
      assert.equal(j.legs[0].depart.time, clock("08:20"));
      assert.equal(j.seconds, 35 * 60);
      const next = plan(hsl, feed, from, to, clock("08:00", "2027-01-01")).journeys[0];
      assert.equal(next.fare, 3.35);
      assert.ok(plan(hsl, feed, from, to, clock("08:00", "2027-02-23")).expired);
    }
  }
});
test("cache loads just the requested regional shard and evicts other regions", async (t) => {
  const read = scheduleCache(),
    signal = new AbortController().signal;
  const paths = [];
  t.mock.method(globalThis, "fetch", async (path) => {
    paths.push(path);
    return new Response(readFileSync("public" + path));
  });
  const ferry = hsl.schedules.find((s) => s.mode === "ferry");
  await read(hsl, ferry, signal);
  await read(hsl, ferry, signal);
  for (const source of pune.schedules)
    await assert.rejects(read(pune, source, signal), /Schedule unavailable/);
  await read({ ...hsl, id: "other-fixture" }, ferry, signal);
  await read(hsl, ferry, signal);
  await assert.rejects(read(hsl, ferry, AbortSignal.abort()));
  assert.deepEqual(
    paths.map((p) => p.split("/").at(-1)),
    [ferry.file, ferry.file, ferry.file],
  );
});

// Single service day prevents tomorrow's run from masking a missed departure.
function mixedRide(runs, query = "09:00", offset = 0) {
  const fixture = {
    version,
    mode: "bus",
    start: "2026-12-28",
    end: "2026-12-28",
    stations: [
      ["Origin", bhosari, ""],
      ["Destination", station, ""],
    ],
    patterns: [
      {
        line: "Test",
        agency: "Fixture",
        stops: [0, 1],
        offsets: [offset, offset + 600],
        metres: [],
        services: { 1111111: runs },
      },
    ],
    fares: {},
    transfers: {},
  };
  return planTransit(fixture, bhosari, station, clock(query)).journeys[0]?.legs[0].depart;
}
const windowRun = [8 * 3600, 10 * 3600, 600];
test("an expired 08:05 exact run does not hide the 08:00–10:00 frequency window", () => {
  const runs = [windowRun, [8 * 3600 + 300]];
  // From a 09:00 query allow one minute to board, then half a headway.
  assert.equal(mixedRide(runs)?.time, clock("09:06"));
  assert.equal(mixedRide(runs, "08:59")?.time, clock("09:05"));
});
test("earliest departure wins among overlapping scheduled and frequency services", () => {
  const exact = [9 * 3600 + 180];
  const faster = [9 * 3600, 10 * 3600, 120];
  assert.equal(mixedRide([windowRun, exact])?.time, clock("09:03"));
  assert.equal(mixedRide([exact, faster, windowRun])?.time, clock("09:02"));
  assert.equal(mixedRide([windowRun, [9 * 3600 + 360]])?.gap, 0);
  assert.equal(mixedRide([windowRun, exact], "09:00", 180)?.time, clock("09:06"));
  assert.equal(mixedRide([windowRun], "09:54"), undefined);
  assert.equal(mixedRide([windowRun, [36000]], "09:54")?.time, clock("10:00"));
});

test("only approved regional extracts are public and HSL remains credited", () => {
  const files = hsl.schedules.map((s) => s.file);
  assert.deepEqual(readdirSync("public/transit").sort(), ["NOTICE.txt", ...files].sort());
  const notice = readFileSync("public/transit/NOTICE.txt", "utf8");
  assert.match(notice, /© HSL 2026/);
  assert.match(notice, /CC BY 4.0/);
});
