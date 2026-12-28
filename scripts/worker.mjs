import {mkdirSync,copyFileSync} from "node:fs";

// MapLibre 6 resolves the module worker relative to its own distribution.
// Preserve those sibling paths independently of Next's chunk names.
mkdirSync("public/maplibre",{recursive:true});
for (const name of ["maplibre-gl-worker.mjs","maplibre-gl-shared.mjs"]) {
  copyFileSync(`node_modules/maplibre-gl/dist/${name}`,`public/maplibre/${name}`);
}
