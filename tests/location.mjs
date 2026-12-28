import test from "node:test";
import assert from "node:assert/strict";
import { locationError } from "../src/map/location.ts";

test("permission errors give distinct recovery advice", () => {
  assert.match(locationError(1), /settings/);
  assert.match(locationError(2), /unavailable/);
  assert.match(locationError(3), /timed out/);
});

import { tracker, quality, deviations, metres } from "../src/map/guidance.ts";

test("synthetic trace interpolates provider step lengths and times, follows a bend and approaches arrival", () => {
  const points = [
    [0, 0],
    [0.001, 0],
    [0.001, 0.001],
  ];
  const project = tracker({
    geometry: { type: "MultiLineString", coordinates: [points] },
    distance: 225,
    time: 160,
    steps: [
      { from_index: 0, to_index: 1, distance: 110, time: 60, instruction: { text: "East" } },
      { from_index: 1, to_index: 2, distance: 115, time: 100, instruction: { text: "North" } },
      { from_index: 2, to_index: 2, distance: 0, time: 0, instruction: { text: "End" } },
    ],
  });
  const trace = (x, y, accuracy = 8) => project({ point: [x, y], accuracy, timestamp: 1 });
  const first = trace(0.0005, 0);
  assert.equal(Math.round(first.remaining), 170);
  assert.equal(Math.round(first.seconds), 130);
  assert.equal(first.next.instruction.text, "North");
  const halfway = trace(0.001, 0.0005);
  assert.equal(halfway.step.instruction.text, "North");
  assert.equal(Math.round(halfway.seconds), 50);
  assert.ok(halfway.fraction > first.fraction);
  assert.ok(!trace(0.001, 0.001, 32).nearEnd);
  assert.ok(trace(0.001, 0.001).nearEnd);
  assert.ok(metres([179.999, 0], [-179.999, 0]) < 230);
});
test("GPS quality and sustained deviation guard against jitter and invalid fixes", () => {
  const fix = { timestamp: 20000, accuracy: 9, point: [73.85, 18.52] };
  assert.equal(quality(fix, 20000), "");
  assert.match(quality(fix, 35000), /Stale/);
  assert.match(quality({ ...fix, accuracy: 80 }, 21000), /Weak/);
  assert.match(quality({ ...fix, point: [0, 100] }, 21000), /Invalid/);
  const d = deviations();
  const sample = (seconds, offset, accuracy = 8) =>
    d.check({ ...fix, accuracy, timestamp: seconds * 1000 }, offset);
  assert.equal(sample(0, 60), false);
  assert.equal(sample(5, 60), false);
  assert.equal(sample(10, 10), false);
  assert.equal(sample(15, 100), false);
  assert.equal(sample(20, 100, 60), false);
  assert.equal(sample(25, 90), false);
  assert.equal(sample(30, 90), false);
  assert.equal(sample(35, 90), true);
});
