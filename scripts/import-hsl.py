"""Stream the HSL fixture from a checksum-pinned source without unpacking it."""
import csv
import hashlib
import io
import json
import sys
import zipfile
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

SHA = "24dc997ef4cc195133f0a14b3c02d7bcd90a9cfe811d00f7992c2b940d2e97fa"
LINES = {"1004": "tram", "1019": "ferry", "3002A": "train", "31M2": "metro", "1020": "bus"}
TYPES = {"0": "tram", "4": "ferry", "109": "train", "1": "metro", "702": "bus"}


def check(ok):
    if not ok:
        raise ValueError("Unexpected HSL fixture")


def date_of(value):
    return date(int(value[:4]), int(value[4:6]), int(value[6:]))


def clock(value):
    h, m, s = map(int, value.split(":"))
    check(0 <= h < 48 and 0 <= m < 60 and 0 <= s < 60)
    return 3600*h + 60*m + s


archive = Path(sys.argv[1])
digest = hashlib.sha256()
with archive.open("rb") as raw:
    for part in iter(lambda: raw.read(1024*1024), b""):
        digest.update(part)
check(digest.hexdigest() == SHA)
z = zipfile.ZipFile(archive)


def rows(name):
    with z.open(name+".txt") as raw:
        yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig"))


info, = rows("feed_info")
agency, = rows("agency")
check(agency["agency_timezone"] == "Europe/Helsinki")
first, last = date_of(info["feed_start_date"]), date_of(info["feed_end_date"])
dates = [first+timedelta(days=i) for i in range((last-first).days+1)]
exceptions = defaultdict(dict)
for r in rows("calendar_dates"):
    check(r["exception_type"] in ("1", "2"))
    exceptions[r["service_id"]][date_of(r["date"])] = r["exception_type"] == "1"
calendars = {}
for r in rows("calendar"):
    key = r["service_id"]
    start, end = date_of(r["start_date"]), date_of(r["end_date"])
    days = [r[d] == "1" for d in "monday tuesday wednesday thursday friday saturday sunday".split()]
    calendars[key] = "#" + "".join("1" if exceptions[key].get(d, start <= d <= end and days[d.weekday()]) else "0" for d in dates)

routes = {r["route_id"]: r for r in rows("routes") if r["route_id"] in LINES}
trips = {r["trip_id"]: r for r in rows("trips") if r["route_id"] in routes}
stops = {r["stop_id"]: r for r in rows("stops")}
times = defaultdict(list)
with z.open("stop_times.txt") as raw:
    header = next(raw).decode("utf-8-sig").strip().split(",")
    check(header[0] == "trip_id")
    wanted = {k.encode() for k in trips}
    for row in csv.DictReader((b.decode() for b in raw if b.split(b",",1)[0] in wanted), fieldnames=header):
        times[row["trip_id"]].append((int(row["stop_sequence"]), row["stop_id"], clock(row["arrival_time"]),
                                      clock(row["departure_time"]), row["pickup_type"], row["drop_off_type"]))
check(len(times) == len(trips))
for rid, mode in LINES.items():
    route = routes[rid]
    check(TYPES[route["route_type"]] == mode)
    stations, ids, patterns = [], {}, {}
    for tid, trip in trips.items():
        if trip["route_id"] != rid:
            continue
        mask = calendars[trip["service_id"]]
        if "1" not in mask:
            continue
        seq, stop_ids, arr, dep, pickup, drop = zip(*sorted(times[tid]))
        check(len(set(seq)) == len(seq) >= 2)
        check(all(a <= b for a, b in zip(arr, dep)) and all(a <= b for a, b in zip(dep, arr[1:])))
        for sid in stop_ids:
            if sid not in ids:
                ids[sid] = len(stations)
                r = stops[sid]
                x, y = float(r["stop_lon"]), float(r["stop_lat"])
                check(24 < x < 26 and 59 < y < 61 and r["stop_name"])
                stations.append([r["stop_name"], [x, y], r["zone_id"]])
        order = tuple(ids[s] for s in stop_ids)
        arrivals = tuple(a-dep[0] for a in arr)
        departures = tuple(a-dep[0] for a in dep)
        key = (order, arrivals, departures, pickup, drop)
        if key not in patterns:
            patterns[key] = dict(line=route["route_short_name"], agency="HSL", stops=order, offsets=departures,
                                 arrivals=arrivals, metres=[], services={},
                                 boardable=[s in ("", "0") for s in pickup], alightable=[s in ("", "0") for s in drop])
        patterns[key]["services"].setdefault(mask, []).append([dep[0]])
    check(patterns)
    for p in patterns.values():
        for starts in p["services"].values():
            starts.sort()
    data = dict(version=SHA, mode=mode, start=str(first), end=str(last), stations=stations, patterns=list(patterns.values()), fares={}, transfers={})
    print(mode, len(stations),len(patterns),set(s[2] for s in stations),stations[0],stations[-1])
    target = Path(__file__).resolve().parents[1] / "public" / "transit" / ("hsl-"+mode+"-"+SHA[:8]+".json")
    target.write_text(json.dumps(data,ensure_ascii=False,separators=(",", ":"))+"\n",encoding="utf8")
