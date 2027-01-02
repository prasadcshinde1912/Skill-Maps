"""Offline Pune region adapter. See docs/local-places.md for provenance and refresh."""
import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path

# PCMC's SARATHI municipal history p.25. Apply only to the named area nodes,
# never infer a municipal boundary from proximity.
pcmc = {"n681267312", "n681268678", "n1226551292", "n1229121214",
        "n1432902742", "n3147833520", "n10855739084", "n691256347"}
bounds = [73.69, 18.40, 74.02, 18.76]
kinds = set("city town suburb neighbourhood quarter locality village hamlet".split())
amenities = set("college university library school hospital townhall theatre bus_station courthouse arts_centre marketplace".split())
society = re.compile(r"\b(society|socity|chs|co-?op(?:erative)?)\b|सोसायटी|सहकारी", re.I)
unsafe = re.compile(r"[<>@#=|\x00-\x1f]|https?:|www\.|\d{5}|^\d+[, /-]|\b(flat|house|plot|survey|bungalow|residence|mobile|phone|email)\b", re.I)


def label(s):
    s = " ".join(s.split())
    return s if 2 <= len(s) <= 105 and not unsafe.search(s) and any(c.isalpha() for c in s) else ""


def distance(a, b):
    return math.hypot((a[0]-b[0])*105, (a[1]-b[1])*111)


def make(row, category):
    tags = row["tags"]
    uid = row["type"][0]+str(row["id"])
    if tags.get("access") in ("no", "private") or tags.get("building") in ("house", "detached", "bungalow"):
        return
    if "google" in tags.get("source", "").lower():
        return
    if category == "areas":
        if tags.get("place") not in kinds:
            return
        kind = "area"
    elif category == "streets":
        kind = "street"
    elif (tags.get("amenity") in amenities or "tourism" in tags or "historic" in tags or
          tags.get("railway") == "station" or tags.get("leisure") == "park"):
        kind = "landmark"
    elif society.search(tags["name"]) and (tags.get("landuse") == "residential" or
                                           tags.get("building") in ("residential", "apartments", "yes")):
        kind = "society"
    else:
        return
    name = label(tags.get("name:en", "")) or label(tags["name"])
    if not name or name.lower() in ("unnamed", "road", "park", "school", "hospital", "college", "bus station"):
        return
    aliases = []
    for key in ("name:mr", "name", "alt_name", "alt_name:mr", "alt_name:en", "loc_name", "short_name"):
        for s in tags.get(key, "").split(";"):
            s = label(s)
            if s and s != name and s not in aliases:
                aliases.append(s)
    pos = row.get("center", row)
    if kind == "street":
        line = row["geometry"]
        pos = line[len(line)//2]  # actual vertex, not a bbox center off the road
    point = [pos["lon"], pos["lat"]]
    if not (bounds[0] <= point[0] <= bounds[2] and bounds[1] <= point[1] <= bounds[3]):
        return
    parts = []
    if kind != "area":
        for key in ("addr:street", "addr:suburb", "addr:neighbourhood"):
            s = label(tags.get(key, ""))
            if s and s != name and s not in parts:
                parts.append(s)
    if uid in pcmc or tags.get("addr:city", "").lower() in ("pimpri-chinchwad", "pimpri chinchwad"):
        parts.append("Pimpri-Chinchwad")
    code = tags.get("addr:postcode") or tags.get("postal_code", "")
    if re.fullmatch(r"4[0-9]{5}", code):
        parts.append(code)
    return [uid, kind, name, aliases[:8], point, parts]


def build(folder):
    snapshots = []
    records = {}
    roads = {}
    for category in ("areas", "sites", "streets"):
        src = json.loads((folder / (category + ".json")).read_text())
        if src.get("remark") or not src["elements"] or "ODbL" not in src["osm3s"]["copyright"]:
            raise ValueError("Incomplete or unlicensed input")
        snapshots.append(src["osm3s"]["timestamp_osm_base"])
        for row in src["elements"]:
            item = make(row, category)
            if not item or item[0] in records:
                continue
            if item[1] == "street":
                # Distinct tagged alternate names can belong to different portions of a road.
                key = (item[2].casefold(), row["tags"].get("alt_name"), row["tags"].get("name:mr"))
                roads.setdefault(key, []).append((len(row["geometry"]), item))
            else:
                records[item[0]] = item
    for group in roads.values():
        chosen = []
        for _, item in sorted(group, reverse=True):
            if all(distance(item[4], p) > 2 for p in chosen):
                chosen.append(item[4])
                records[item[0]] = item
    # Proximity is not containment. Only append an explicitly labelled nearby
    # named locality for non-area features, never a fabricated street address.
    areas = [row for row in records.values() if row[1] == "area"]
    for row in records.values():
        if row[1] == "area":
            continue
        nearby = min(areas, key=lambda area: distance(row[4], area[4]))
        if distance(row[4], nearby[4]) <= 1.5 and nearby[2] != row[2] and nearby[2] not in row[5]:
            row[5].append("Near " + nearby[2])
    if len(records) > 10000 or len(set(t[:10] for t in snapshots)) != 1:
        raise ValueError("Split the region or use same-day snapshots")
    return dict(license="ODbL-1.0", credit="© OpenStreetMap contributors",
                snapshot=min(snapshots), rows=list(records.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("extracts", type=Path)
    parser.add_argument("index", type=Path)
    parser.add_argument("--verify", action="store_true", help="Compare to the source without writing")
    args = parser.parse_args()
    data = build(args.extracts)
    # Keep individual feature changes reviewable in Git.
    metadata = {k: v for k, v in data.items() if k != "rows"}
    lines = [json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in data["rows"]]
    contents = json.dumps(metadata, ensure_ascii=False)[:-1] + ', "rows": [\n' + ",\n".join(lines) + "\n]}\n"
    if len(contents.encode()) > 1500000:
        raise ValueError("Split this region")
    if args.verify:
        if json.loads(args.index.read_text()) != data:
            raise ValueError("Release differs from source. Reject unverified edits.")
    else:
        args.index.write_text(contents)
    print(data["snapshot"], Counter(r[1] for r in data["rows"]))
