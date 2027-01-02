import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { indexRegion, pune, mergePlaces, osmLink } from "../src/places/local.ts";

const snapshot = readFileSync("public" + pune.file);
const data = JSON.parse(snapshot);
const find = indexRegion(pune, data);
const center = [73.85, 18.52];
const results = (text, point = center, auto = true, remote = []) =>
  mergePlaces(text, point, find(text, point, auto), remote);

test("real snapshot supplies Marathi names, regional spelling and tagged aliases", () => {
  for (const [name, queries] of [
    ["Kaspate Vasti", ["Kaspate Wasti Pune", "कस्पटे वस्ती", "कस्पटे वसती"]],
    ["Hinjawadi", ["Hinjewadi", "Hinjavadi", "हिंजवडी"]],
    ["Bhosari", ["भोसरी", "Bhosari PCMC", "Bhosari Pune 411039", "भोसरी ४११०३९"]],
    ["Fergusson College", ["फर्ग्युसन महाविद्यालय", "Fergusson College Pune"]],
    ["Aga Khan Palace", ["आगा खान पॅलेस"]],
    ["Patrakar Cooperative Housing Society", ["Patrakar CHS Pune", "Patrakar Nagar"]],
    ["Gopal Krushna Gokhale Path", ["FC Road", "FC Rd", "फर्ग्युसन कॉलेज रस्ता"]],
    ["Pune Junction", ["Pune Jn", "पुणे जंक्शन"]],
  ]) {
    for (const q of queries) {
      for (const auto of [true, false]) {
        const [r] = results(q, center, auto);
        assert.equal(r?.name, name, q);
        assert.ok(r.approximate);
        assert.deepEqual(r.point, data.rows.find(row => row[0] === r.osm)[4]);
      }
    }
  }
  assert.equal(results("Pune Rai")[0].name, "Pune Railway Station");
  assert.equal(results("Wadia Col")[0].name, "Wadia College");
});

test("missing sublocalities and numbers never turn a broader area into an exact pin", () => {
  for (const q of ["Landge Wasti Bhosari", "Landge Wasti, Bhosari Pune", "लांडगे वस्ती भोसरी पुणे",
    "Synthetic Vasti Bhosari PCMC"]) {
    for (const auto of [true, false]) {
      const hits = results(q, center, auto);
      assert.deepEqual(hits.map(r => [r.name, r.osm, r.precision, r.broader, r.approximate]),
        [["Bhosari", "n1226551292", "area", true, true]]);
    }
  }
  const [society] = results("Plot 99999, Patrakar CHS, Pune");
  assert.equal(society.kind, "society");
  assert.ok(society.broader);
  for (const q of ["Landge Wasti", "Landge Wasti Bhosari London", "Bhosari 411038", "Bhosari Mumbai",
    "Shaniwar Wada London", "350 Fifth Avenue, New York", "Eiffel Tower Paris", "Sydney Opera House",
    "Synthetic Wasti Pune", "221B Baker Street London"]) assert.deepEqual(results(q), [], q);
});

test("one nearby street segment per name, ranked by the chosen viewport", () => {
  const rows = data.rows.filter(r => r[2] === "Spine Road");
  const chosen = new Set();
  for (const row of rows) {
    const matches = results("Spine Road", row[4], false);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].osm, row[0]);
    chosen.add(matches[0].osm);
  }
  assert.ok(chosen.size > 1);
  assert.ok(results("Pune").length <= 6);
});

test("merge keeps verified provider pins and remote homonyms, with a map-center tie break", () => {
  const [landmark] = results("Fergusson College");
  const provider = { name: landmark.name, point: landmark.point, address: "Provider fixture" };
  const other = { ...provider, point: [73.65, 18.52] };
  assert.deepEqual(results("Fergusson College", center, true, [other, provider]), [provider, other]);
  assert.deepEqual(results("Fergusson College", other.point, true, [provider, other]), [other, provider]);
});

test("correction links refer only to the mapped feature and malformed packs fail closed", () => {
  assert.equal("sha256-" + createHash("sha256").update(snapshot).digest("base64"), pune.integrity);
  assert.equal(osmLink(results("Bhosari")[0].osm), "https://www.openstreetmap.org/node/1226551292");
  const row = data.rows[0];
  for (const rows of [[row,row], [[...row.slice(0,4),[0,0],[]]], [["n../x", ...row.slice(1)]], []])
    assert.throws(() => indexRegion(pune, {...data, rows}));
  assert.throws(() => indexRegion(pune, {...data, license: ""}));
});

test("a shorter distant namesake cannot override provider locality ranking", () => {
  const remote = [
    { name: "Example City Opera House", address: "Synthetic fixture", point: [0, 0] },
    { name: "Example City Opera", address: "Synthetic fixture", point: [1, 1] },
  ];
  assert.deepEqual(mergePlaces("Example City Opera", center, [], remote), remote);
});
