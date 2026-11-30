#!/usr/bin/env python3
"""Génère un fichier de données compact (lignes, directions, arrêts, horaires) à partir d'un GTFS (Fil Bleu, Rémi...).
Usage: python3 build_data.py <dossier_gtfs_decompresse> <sortie.json>"""
import csv, json, sys, collections, datetime
src, out = sys.argv[1], sys.argv[2]
rd = lambda f: csv.DictReader(open(f"{src}/{f}", encoding="utf-8-sig", newline=""))

import re
def natural(s): return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s or "")]

def hms(s):
    if not s: return None
    h, m, sec = s.split(":"); return int(h) * 3600 + int(m) * 60 + int(sec)

agencies, aidx = [], {}
for a in sorted(rd("agency.txt"), key=lambda a: natural(a["agency_name"])):
    aidx[a["agency_id"]] = len(agencies); agencies.append([a["agency_id"], a["agency_name"]])
raw_routes = list(rd("routes.txt"))
if len(agencies) > 1:   # réseau régional : tri par agence (département) puis par nom de ligne
    raw_routes.sort(key=lambda r: (aidx.get(r.get("agency_id"), 99), natural(r["route_short_name"])))
else:
    raw_routes.sort(key=lambda r: int(r.get("route_sort_order") or 9999))
routes, rindex = [], {}
for r in raw_routes:
    rindex[r["route_id"]] = len(routes)
    routes.append({"id": r["route_id"], "n": r["route_short_name"] or r["route_long_name"][:4], "l": r["route_long_name"],
                   "c": "#" + (r["route_color"] or "164292"), "tc": "#" + (r["route_text_color"] or "ffffff"),
                   "t": int(r["route_type"] or 3), "a": aidx.get(r.get("agency_id"), 0)})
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
for _tid, (_r, _d, _h) in trips.items():
    if _h not in hidx: hidx[_h] = len(hs); hs.append(_h)
HF = 1000 if len(hs) < 1000 else 10000   # v = direction * HF + indice du terminus
tmap, clash = {}, 0
for tid, (r, d, h) in trips.items():
    key = tid.rsplit("#", 1)[-1]
    val = dindex.get((r, d))
    if val is None: continue
    v = val * HF + hidx[h]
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
    last = None   # heure manquante : on reprend la précédente (ou la première connue)
    for i, (sq, sid, a) in enumerate(lst):
        if a is None: lst[i] = (sq, sid, last)
        else: last = a
    first = next((a for _, _, a in lst if a is not None), 0)
    lst = [(sq, sid, first if a is None else a) for sq, sid, a in lst]
    t0 = lst[0][2]
    flat = []
    for _, sid, a in lst: flat += [sidx[sid], a - t0]
    key = tuple(flat)
    if key not in pidx: pidx[key] = len(pats); pats.append(flat)
    sched[dindex[(r, d)]].append([svcidx[tripsvc[tid]], t0, pidx[key], hidx[h], tid.rsplit("#", 1)[-1]])
for k in sched: sched[k].sort(key=lambda x: x[1])
data = {"built": datetime.date.today().isoformat(), "end": max(c["end_date"] for c in cal),
        "hf": HF, "agencies": agencies, "routes": routes, "dirs": dirs, "stops": stops, "heads": hs, "trips": tmap,
        "svc": svc, "pats": pats, "sched": {str(k): v for k, v in sched.items()}}
json.dump(data, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("services", len(svc), "motifs", len(pats), "départs", sum(len(v) for v in sched.values()), "|", "routes", len(routes), "dirs", len(dirs), "stops", len(stops), "heads", len(hs), "trips", len(tmap), "clashes", clash)
