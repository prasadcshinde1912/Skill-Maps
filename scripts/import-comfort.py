"""Offline only. Pass an Overpass JSON response and output filename. Discard user metadata."""
import json
import sys
from pathlib import Path

# Sample query (longitude, latitude in the output, south/west/north/east in Overpass):
# [out:json][timeout:25];(way["highway"]["smoothness"](18.39,73.69,18.72,74.03);way["highway"]["surface"](18.535,73.79,18.575,73.83);way["highway"]["surface"](18.511,73.835,18.537,73.878););out meta geom;
classes = set("trunk primary secondary tertiary residential living_street unclassified primary_link secondary_link tertiary_link cycleway footway path pedestrian".split())
source = json.loads(Path(sys.argv[1]).read_text())
if source.get("remark") or not source["elements"]:
    raise ValueError("Missing or incomplete extract")
ways = []
for w in source["elements"]:
    t = w["tags"]
    if t["highway"] not in classes or t.get("access") in ("private", "no", "customers"):
        continue
    if any(t.get(key) not in (None, "no", "0") for key in ("bridge", "layer", "tunnel")):
        continue
    if not (t.get("smoothness") or t.get("surface")):
        continue
    ways.append(dict(id=w["id"], edited=w["timestamp"][:10], name=t.get("name"),
                     highway=t["highway"], surface=t.get("surface"), smoothness=t.get("smoothness"),
                     line=[[p["lon"], p["lat"]] for p in w["geometry"]]))
output = dict(credit="© OpenStreetMap contributors", license="https://opendatacommons.org/licenses/odbl/1-0/",
              snapshot=source["osm3s"]["timestamp_osm_base"], ways=ways)
Path(sys.argv[2]).write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n")
print(len(ways), "ways,", sum(bool(w['smoothness']) for w in ways), "with smoothness")
