#!/usr/bin/env python3
"""Génère data.json (lignes, directions, arrêts, correspondance trajets) à partir du GTFS Fil Bleu.
Usage: python3 build_data.py <dossier_gtfs_decompresse> <sortie.json>"""
import csv, json, sys, collections, datetime
src, out = sys.argv[1], sys.argv[2]
rd = lambda f: csv.DictReader(open(f"{src}/{f}", encoding="utf-8-sig", newline=""))

def hms(s):
    h, m, sec = (s or "0:0:0").split(":"); return int(h) * 3600 + int(m) * 60 + int(sec)

routes, rindex = [], {}
for r in sorted(rd("routes.txt"), key=lambda r: int(r.get("route_sort_order") or 9999)):
    rindex[r["route_id"]] = len(routes)
    routes.append({"id": r["route_id"], "n": r["route_short_name"], "l": r["route_long_name"],
                   "c": "#" + (r["route_color"] or "164292"), "tc": "#" + (r["route_text_color"] or "ffffff"),
                   "t": int(r["route_type"] or 3)})
stopname = {s["stop_id"]: s["stop_name"] for s in rd("stops.txt")}

trips = {}
for t in rd("trips.txt"):
    if t["route_id"] in rindex:
        trips[t["trip_id"]] = (rindex[t["route_id"]], int(t["direction_id"] or 0), t["trip_headsign"])

seqs = collections.defaultdict(list)
for st in rd("stop_times.txt"):
    if st["trip_id"] in trips:
        seqs[st["trip_id"]].append((int(st["stop_sequence"]), st["stop_id"], hms(st["arrival_time"] or st["departure_time"])))

# regroupe les trajets par (ligne, direction)
pos = collections.defaultdict(lambda: collections.defaultdict(list))
heads = collections.defaultdict(collections.Counter)
for tid, lst in seqs.items():
    r, d, h = trips[tid]
    lst.sort(); n = len(lst)
    heads[(r, d)][h] += 1
    for i, (_, sid, _a) in enumerate(lst):
        pos[(r, d)][sid].append(i / max(n - 1, 1))

dirs, dindex = [], {}
for (r, d) in sorted(pos):
    order = sorted(pos[(r, d)], key=lambda s: sum(pos[(r, d)][s]) / len(pos[(r, d)][s]))
    dindex[(r, d)] = len(dirs)
    dirs.append({"r": r, "d": d, "h": heads[(r, d)].most_common(1)[0][0], "s": order})

# table compacte des arrêts (stop_id -> nom)
stops, sidx = [], {}
for dd in dirs:
    new = []
    for sid in dd["s"]:
        if sid not in sidx:
            sidx[sid] = len(stops); stops.append([sid, stopname.get(sid, sid)])
        new.append(sidx[sid])
    dd["s"] = new

# correspondance trajet -> (direction, headsign), clé = fin du trip_id (après le dernier '#')
hs, hidx = [], {}
tmap, clash = {}, 0
for tid, (r, d, h) in trips.items():
    if h not in hidx: hidx[h] = len(hs); hs.append(h)
    key = tid.rsplit("#", 1)[-1]
    val = dindex.get((r, d))
    if val is None: continue
    v = val * 1000 + hidx[h]
    if key in tmap and tmap[key] != v: clash += 1
    tmap[key] = v
# --- horaires théoriques compacts : services, motifs (arrêt + décalage depuis le départ), départs par direction
cal = list(rd("calendar.txt"))
svc, svcidx = [], {}
adds, rems = collections.defaultdict(list), collections.defaultdict(list)
for c in rd("calendar_dates.txt"):
    (adds if c["exception_type"] == "1" else rems)[c["service_id"]].append(int(c["date"]))
calmap = {c["service_id"]: c for c in cal}
for sid in sorted(set(calmap) | set(adds) | set(rems)):
    c = calmap.get(sid)
    mask = sum(1 << i for i, dname in enumerate(["monday","tuesday","wednesday","thursday","friday","saturday","sunday"]) if c and c[dname] == "1")
    svcidx[sid] = len(svc)
    svc.append([int(c["start_date"]) if c else 0, int(c["end_date"]) if c else 0, mask, sorted(adds[sid]), sorted(rems[sid])])
tripsvc = {t["trip_id"]: t["service_id"] for t in rd("trips.txt")}
pats, pidx = [], {}
sched = collections.defaultdict(list)
for tid, lst in seqs.items():
    r, d, h = trips[tid]
    if (r, d) not in dindex or tripsvc.get(tid) not in svcidx: continue
    t0 = lst[0][2]
    flat = []
    for _, sid, a in lst: flat += [sidx[sid], a - t0]
    key = tuple(flat)
    if key not in pidx: pidx[key] = len(pats); pats.append(flat)
    sched[dindex[(r, d)]].append([svcidx[tripsvc[tid]], t0, pidx[key], hidx[h], tid.rsplit("#", 1)[-1]])
for k in sched: sched[k].sort(key=lambda x: x[1])
data = {"built": datetime.date.today().isoformat(), "end": max(c["end_date"] for c in cal),
        "routes": routes, "dirs": dirs, "stops": stops, "heads": hs, "trips": tmap,
        "svc": svc, "pats": pats, "sched": {str(k): v for k, v in sched.items()}}
json.dump(data, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("services", len(svc), "motifs", len(pats), "départs", sum(len(v) for v in sched.values()), "|", "routes", len(routes), "dirs", len(dirs), "stops", len(stops), "heads", len(hs), "trips", len(tmap), "clashes", clash)
