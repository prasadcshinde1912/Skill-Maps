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


import {suggestionPreferenceKey, suggestionsAllowed, saveSuggestions, subscribeSuggestions, suggestionsServerSnapshot} from "../src/map/suggestionPreference.ts";

test("autocomplete defaults on while preserving explicit opt-outs and failing closed if storage is blocked",()=>{
  const values=new Map();
  globalThis.window=Object.assign(new EventTarget(),{localStorage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)}});
  let changes=0;
  const unsubscribe=subscribeSuggestions(()=>changes++);
  try {
    assert.equal(suggestionsServerSnapshot(),true);
    assert.equal(suggestionsAllowed(),true);
    values.set(suggestionPreferenceKey,"unrecognized");
    assert.equal(suggestionsAllowed(),false);
    saveSuggestions(true);
    assert.equal(suggestionsAllowed(),true);
    assert.deepEqual([...values],[[suggestionPreferenceKey,"enabled"]]);
    saveSuggestions(false);
    assert.equal(suggestionsAllowed(),false);
    assert.equal(changes,2);
    values.set(suggestionPreferenceKey,"enabled");
    window.dispatchEvent(Object.assign(new Event("storage"),{key:suggestionPreferenceKey}));
    assert.equal(changes,3);
    assert.equal(suggestionsAllowed(),true);
    values.clear();
    window.dispatchEvent(Object.assign(new Event("storage"),{key:null}));
    assert.equal(changes,4);
    assert.equal(suggestionsAllowed(),true);
    const storage=window.localStorage;
    Object.defineProperty(window,"localStorage",{configurable:true,get(){throw Error("blocked")}});
    assert.equal(suggestionsAllowed(),false);
    saveSuggestions(true);assert.equal(suggestionsAllowed(),true);
    saveSuggestions(false);assert.equal(suggestionsAllowed(),false);
    Object.defineProperty(window,"localStorage",{configurable:true,value:storage});
    saveSuggestions(false);
  } finally {unsubscribe();delete globalThis.window;}
});
