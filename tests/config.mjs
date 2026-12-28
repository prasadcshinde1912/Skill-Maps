import test from "node:test";
import assert from "node:assert/strict";
import {coordinates, styleUrl, renderPixelRatio, tileCacheZoomLevels} from "../src/map/config.ts";

test("input order and Web Mercator bounds", () => {
  assert.deepEqual(coordinates(" -12.5, 180 "), [180,-12.5]);
  for (const text of ["1,",",0","90,1","2,181","1,2,3","NaN,1","0x1,1"])
    assert.equal(coordinates(text),null);
});
test("only supported public basemaps", () => {
  for (const url of [undefined,"https://example.org/styles/dark","javascript:alert(1)"])
    assert.equal(styleUrl(url,"liberty"),"https://tiles.openfreemap.org/styles/liberty");
});

test("map GPU drawing buffer and retained tile levels have conservative bounds",()=>{
  assert.equal(renderPixelRatio(1),1);
  assert.equal(renderPixelRatio(1.25),1.25);
  assert.equal(renderPixelRatio(3),1.5);
  assert.equal(renderPixelRatio(NaN),1);
  assert.equal(renderPixelRatio(0),1);
  assert.equal(tileCacheZoomLevels,2);
});
