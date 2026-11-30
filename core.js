/* core.js : décodage GTFS-RT (protobuf) et calcul des prochains passages.
   Aucune dépendance. Utilisable dans le navigateur (window.FB) et dans Node (module.exports). */
(function (root) {
  'use strict';
  var utf8 = new TextDecoder('utf-8');

  // --- lecture protobuf minimale -------------------------------------------------
  function varint(r) {
    var v = 0, mul = 1, b;
    do { b = r.buf[r.pos++]; v += (b & 0x7f) * mul; mul *= 128; } while (b & 0x80);
    return v; // exact jusqu'à 2^53 (largement suffisant pour des horodatages)
  }
  // Appelle cb(champ, type, valeur) ; pour type 2, valeur = [début, fin]
  function fields(buf, start, end, cb) {
    var r = { buf: buf, pos: start };
    while (r.pos < end) {
      var tag = varint(r), f = tag >>> 3, t = tag & 7;
      if (t === 0) cb(f, 0, varint(r));
      else if (t === 2) { var len = varint(r); cb(f, 2, [r.pos, r.pos + len]); r.pos += len; }
      else if (t === 1) r.pos += 8;
      else if (t === 5) r.pos += 4;
      else throw new Error('protobuf: type de champ inconnu ' + t);
    }
  }
  function str(buf, span) { return utf8.decode(buf.subarray(span[0], span[1])); }

  function stopTimeEvent(buf, span) {
    var time = 0;
    fields(buf, span[0], span[1], function (f, t, v) { if (f === 2 && t === 0) time = v; });
    return time;
  }

  // --- décodage d'un flux trip-updates ------------------------------------------
  function decodeFeed(buf) {
    var out = { timestamp: 0, entities: [] };
    fields(buf, 0, buf.length, function (f, t, v) {
      if (f === 1 && t === 2) {
        fields(buf, v[0], v[1], function (g, u, w) { if (g === 3 && u === 0) out.timestamp = w; });
      } else if (f === 2 && t === 2) {
        var e = null;
        fields(buf, v[0], v[1], function (g, u, w) {
          if (g !== 3 || u !== 2) return; // trip_update
          e = { key: '', cancelled: false, live: false, ts: 0, stops: [] };
          fields(buf, w[0], w[1], function (h, x, y) {
            if (h === 1 && x === 2) { // TripDescriptor
              fields(buf, y[0], y[1], function (i, z, q) {
                if (i === 1 && z === 2) { var id = str(buf, q); e.key = id.slice(id.lastIndexOf('#') + 1); }
                else if (i === 4 && z === 0 && q === 3) e.cancelled = true;
              });
            } else if (h === 3 && x === 2) { // VehicleDescriptor présent = véhicule suivi
              e.live = true;
            } else if (h === 4 && x === 0) { // horodatage de la mise à jour
              e.ts = y;
            } else if (h === 2 && x === 2) { // StopTimeUpdate
              var s = { id: '', arr: 0, dep: 0, skipped: false };
              fields(buf, y[0], y[1], function (i, z, q) {
                if (i === 2 && z === 2) s.arr = stopTimeEvent(buf, q);
                else if (i === 3 && z === 2) s.dep = stopTimeEvent(buf, q);
                else if (i === 4 && z === 2) s.id = str(buf, q);
                else if (i === 5 && z === 0 && q === 1) s.skipped = true;
              });
              e.stops.push(s);
            }
          });
        });
        if (e) out.entities.push(e);
      }
    });
    // Certains flux (Rémi) publient plusieurs versions d'un même trajet : on garde la plus récente
    var best = {}, list = [];
    out.entities.forEach(function (e) {
      var b = best[e.key];
      if (!b) { best[e.key] = e; list.push(e); }
      else if (e.ts > b.ts) { list[list.indexOf(b)] = e; best[e.key] = e; }
    });
    out.entities = list;
    return out;
  }

  // --- données statiques -----------------------------------------------------------
  function buildIndex(data) {
    var dir = {}, stop = {};
    data.dirs.forEach(function (d, i) { dir[data.routes[d.r].id + '|' + d.d] = i; });
    data.stops.forEach(function (s, i) { stop[s[0]] = i; });
    return { dir: dir, stop: stop };
  }

  // services (calendriers GTFS) actifs à une date locale, mis en cache par jour
  var svcCache = {};
  function activeServices(data, day) {
    var ymd = day.getFullYear() * 10000 + (day.getMonth() + 1) * 100 + day.getDate();
    if (svcCache[ymd] && svcCache[ymd].data === data) return svcCache[ymd].set;
    var wd = (day.getDay() + 6) % 7, set = {};
    data.svc.forEach(function (s, i) {
      if (s[3].indexOf(ymd) >= 0) set[i] = 1;
      else if (s[4].indexOf(ymd) >= 0) return;
      else if (s[0] <= ymd && ymd <= s[1] && (s[2] >> wd) & 1) set[i] = 1;
    });
    svcCache[ymd] = { data: data, set: set };
    return set;
  }

  // Passages à venir d'une direction à un arrêt, triés par heure (secondes epoch).
  // 1) temps réel (flux) ; 2) horaire prévu pour les trajets que le flux ne suit pas encore (sched:true)
  function arrivalsFor(feed, data, idx, dirIdx, stopId, now) {
    var out = [], seen = {}, n, i, HF = data.hf || 1000;
    if (feed) for (n = 0; n < feed.entities.length; n++) {
      var e = feed.entities[n];
      seen[e.key] = 1;
      if (e.cancelled) continue;
      var v = data.trips[e.key];
      if (v === undefined || Math.floor(v / HF) !== dirIdx) continue;
      for (i = 0; i < e.stops.length; i++) {
        var s = e.stops[i];
        if (s.id !== stopId) continue;
        if (s.skipped) break;
        var arr = s.arr || s.dep, dep = s.dep || s.arr;
        if (!arr || dep < now - 15) break; // inconnu ou déjà parti
        out.push({ t: arr, dep: dep, head: data.heads[v % HF], sched: false, away: i });
        break;
      }
    }
    var si = idx.stop[stopId], list = data.sched && data.sched[dirIdx];
    if (si !== undefined && list) {
      var today = new Date(now * 1000); today.setHours(0, 0, 0, 0);
      for (var back = 0; back <= 1; back++) { // la veille couvre les trajets après minuit (heures > 24:00)
        var day = new Date(today.getTime()); day.setDate(day.getDate() - back);
        var base = day.getTime() / 1000, act = activeServices(data, day);
        for (n = 0; n < list.length; n++) {
          var tr = list[n];
          if (!act[tr[0]] || seen[tr[4]]) continue;
          var pat = data.pats[tr[2]];
          for (i = 0; i < pat.length; i += 2) {
            if (pat[i] !== si) continue;
            var t = base + tr[1] + pat[i + 1];
            if (t >= now - 15 && t < now + 4 * 3600) out.push({ t: t, dep: t, head: data.heads[tr[3]], sched: true, away: -1 });
            break;
          }
        }
      }
    }
    out.sort(function (a, b) { return a.t - b.t; });
    return out;
  }

  // Part des trajets du flux reconnus par data.json (sert à détecter des données périmées)
  function matchRatio(feed, data) {
    if (!feed.entities.length) return 1;
    var ok = 0;
    feed.entities.forEach(function (e) { if (data.trips[e.key] !== undefined) ok++; });
    return ok / feed.entities.length;
  }

  var api = { decodeFeed: decodeFeed, buildIndex: buildIndex, arrivalsFor: arrivalsFor, matchRatio: matchRatio };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FB = api;
})(typeof self !== 'undefined' ? self : this);
