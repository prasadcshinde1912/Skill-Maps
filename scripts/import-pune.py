"""Offline importer for the two checksum-pinned India_GTFS archives. Python 3.10+."""
import csv
import hashlib
import io
import json
import math
import sys
import zipfile
from collections import defaultdict
from datetime import datetime
from pathlib import Path

VERSION = "47d5d2016c6eb4da7d4f06d26ca33eb87343c559"
PINS = {
    "bus": ("ab98579897126127c1abcad979120f807a115bfa4943fbac318ca62f28aa1733", 689, 7011, 9738),
    "metro": ("a3d47c4055903ad53501e92b9657775f360e230363798aa1cee0b22d8a0932c1", 3, 47, 1602),
}


def check(ok):
    if not ok:
        raise ValueError("Unexpected Pune feed structure or value")


def seconds(value):
    h, m, s = map(int, value.split(":"))
    check(0 <= h < 48 and 0 <= m < 60 and 0 <= s < 60)
    return h * 3600 + m * 60 + s


def point(row, prefix):
    x, y = (round(float(row[prefix + a]), 6) for a in ("lon", "lat"))
    check(73 < x < 75 and 18 < y < 19)
    return [x, y]


def xy(p):
    return p[0] * 105400, p[1] * 111195


def distances(shape, stops):
    # Project stops to the ordered polyline. Suppress fare estimates on
    # ambiguous/backtracking or distant matches instead of using crow-flight km.
    pts = list(map(xy, shape))
    length = 0
    segments = []
    for (x, y), (u, v) in zip(pts, pts[1:]):
        d = math.hypot(u-x, v-y)
        if d:
            segments.append((x, y, u-x, v-y, d, length))
            length += d
    check(segments)
    result = []
    for stop in stops:
        a, b = xy(stop)
        best = (math.inf, 0)
        for x, y, dx, dy, d, offset in segments:
            t = min(1, max(0, ((a-x)*dx + (b-y)*dy)/(d*d)))
            best = min(best, (math.hypot(a-x-t*dx, b-y-t*dy), offset+t*d))
        error, position = best
        if error > 150 or (result and round(position) <= result[-1]):
            return []
        result.append(round(position))
    return result


def convert(mode, path):
    digest, nr, ns, nt = PINS[mode]
    check(hashlib.sha256(path.read_bytes()).hexdigest() == digest)
    z = zipfile.ZipFile(path)

    def rows(name):
        with z.open(name+".txt") as raw:
            yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig"))

    def index(name, key):
        out = {}
        for r in rows(name):
            check(r[key] and r[key] not in out)
            out[r[key]] = r
        return out

    agencies = index("agency", "agency_id")
    check(all(a["agency_timezone"] == "Asia/Kolkata" for a in agencies.values()))
    routes = index("routes", "route_id")
    trips = index("trips", "trip_id")
    stops = index("stops", "stop_id")
    check((len(routes), len(stops), len(trips)) == (nr, ns, nt))
    ids = {k: i for i, k in enumerate(stops)}
    stations = [[r["stop_name"], point(r, "stop_"), r.get("zone_id", "")] for r in stops.values()]
    check(all(r[0].strip() for r in stations))
    info, = rows("feed_info")
    start, end = [datetime.strptime(info["feed_"+k+"_date"], "%Y%m%d").date().isoformat() for k in ("start","end")]
    check(start < end and "calendar_dates.txt" not in z.namelist())
    calendar = {}
    for c in rows("calendar"):
        check(all(c[k+"_date"] == info["feed_"+k+"_date"] for k in ("start","end")))
        days = "".join(c[x] for x in "sunday monday tuesday wednesday thursday friday saturday".split())
        check(set(days) <= set("01") and "1" in days)
        calendar[c["service_id"]] = days

    shapes = defaultdict(list)
    for r in rows("shapes"):
        shapes[r["shape_id"]].append((int(r["shape_pt_sequence"]), point(r, "shape_pt_")))
    times = defaultdict(list)
    for r in rows("stop_times"):
        check(r["arrival_time"] == r["departure_time"] and r["trip_id"] in trips)
        times[r["trip_id"]].append((int(r["stop_sequence"]), ids[r["stop_id"]], seconds(r["departure_time"])))
    frequencies, fares, transfers = {}, {}, {}
    if mode == "metro":
        for f in rows("frequencies"):
            a, b, gap = seconds(f["start_time"]), seconds(f["end_time"]), int(f["headway_secs"])
            check(f["trip_id"] in trips and f["exact_times"] == "0" and 0 < gap < b-a and f["trip_id"] not in frequencies)
            frequencies[f["trip_id"]] = [a, b, gap]
        prices = index("fare_attributes", "fare_id")
        zones = {r[2] for r in stations}
        for f in rows("fare_rules"):
            a, b = f["origin_id"], f["destination_id"]
            price = prices[f["fare_id"]]
            check(a in zones and b in zones and price["currency_type"] == "INR" and 0 < float(price["price"]) <= 62)
            fares[a+"|"+b] = float(price["price"])
        for t in rows("transfers"):
            check(t["transfer_type"] == "2" and int(t["min_transfer_time"]) > 0)
            transfers[str(ids[t["from_stop_id"]])+"|"+str(ids[t["to_stop_id"]])] = int(t["min_transfer_time"])

    patterns = {}
    for tid, t in trips.items():
        route = routes[t["route_id"]]
        check(route["route_type"] == ("3" if mode == "bus" else "1") and route["agency_id"] in agencies)
        seq, order, clock = zip(*sorted(times[tid]))
        check(len(set(seq)) == len(seq) >= 2 and list(clock) == sorted(clock) and clock[0] < clock[-1])
        offsets = tuple(x-clock[0] for x in clock)
        key = (t["route_id"], t["shape_id"], t["direction_id"], order, offsets)
        if key not in patterns:
            shape = [p for _, p in sorted(shapes[t["shape_id"]])]
            metres = distances(shape, [stations[i][1] for i in order])
            patterns[key] = dict(line=route["route_short_name"] if mode=="bus" else route["route_long_name"],
                                 agency=route["agency_id"], stops=order, offsets=offsets,
                                 metres=metres, services={})
        service = patterns[key]["services"].setdefault(calendar[t["service_id"]], [])
        service.append(frequencies.get(tid, [clock[0]]))
    for p in patterns.values():
        for service in p["services"].values():
            service.sort()
    print(mode, start, end, len(patterns), "patterns;", sum(not p["metres"] for p in patterns.values()), "without reliable shape distance;", len(fares), "fare pairs")
    return dict(version=VERSION, mode=mode, start=start, end=end, stations=stations, patterns=list(patterns.values()), fares=fares, transfers=transfers)


if __name__ == "__main__":
    for name in PINS:
        data = convert(name, Path(sys.argv[1]) / (name+".zip"))
        dest = Path(__file__).resolve().parents[1] / ".private" / "transit" / (name+"-"+VERSION[:8]+".json")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(data, ensure_ascii=False, separators=(",",":"))+"\n", encoding="utf8")
