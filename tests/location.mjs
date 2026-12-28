import test from "node:test";
import assert from "node:assert/strict";
import {locationError} from "../src/map/location.ts";

test("permission errors give distinct recovery advice",()=>{
  assert.match(locationError(1),/settings/);
  assert.match(locationError(2),/unavailable/);
  assert.match(locationError(3),/timed out/);
});
