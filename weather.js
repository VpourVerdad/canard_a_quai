/* weather.js : prévisions Open-Meteo transformées en conseils d'habillage pour tes deux trajets.
   Open-Meteo : gratuit, sans clé, CC BY 4.0. Toute la logique est ici (testable sans navigateur). */
(function (root) {
  'use strict';
  var API = 'https://api.open-meteo.com/v1/forecast';
  var GEO = 'https://geocoding-api.open-meteo.com/v1/search';
  var DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  var DEFAULTS = {
    loc: { name: 'Tours', lat: 47.3941, lon: 0.6848 },
    days: [2, 3, 4],                 // jours de bureau (0 = dimanche)
    morning: '07:30', evening: '17:15', dur: 45, // départ et durée porte à porte (15 min à pied + 30 min de transport)
    heat: 3                          // décalage de ressenti : > 0 si tu as vite chaud
  };

  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var toMin = function (s) { var p = s.split(':'); return Number(p[0]) * 60 + Number(p[1]); };
  var fmt = function (m) { return Math.floor(m / 60) + ' h ' + pad(m % 60); };
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dow(key) { var p = key.split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getDay(); }
  function dayLabel(key, todayKey) {
    var n = Math.round((new Date(key + 'T12:00:00') - new Date(todayKey + 'T12:00:00')) / 864e5);
    var name = DAYS[dow(key)];
    return n === 0 ? 'Aujourd’hui' : n === 1 ? 'Demain, ' + name : name.charAt(0).toUpperCase() + name.slice(1);
  }

  // ---------- réseau ----------
  function url(loc) {
    return API + '?latitude=' + loc.lat + '&longitude=' + loc.lon +
      '&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,wind_gusts_10m,weather_code,relative_humidity_2m' +
      '&daily=sunrise,sunset&timezone=auto&forecast_days=4';
  }
  function fetchForecast(loc, fetcher) {
    var f = fetcher || fetch, ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, to = ctl && setTimeout(function () { ctl.abort(); }, 10000);
    return f(url(loc), ctl ? { signal: ctl.signal } : {}).then(function (r) { if (!r.ok) throw new Error('Open-Meteo ' + r.status); return r.json(); }).then(function (j) { clearTimeout(to); return j; }, function (e) { clearTimeout(to); throw e; });
  }
  function search(q, fetcher) {
    return (fetcher || fetch)(GEO + '?count=6&language=fr&format=json&name=' + encodeURIComponent(q)).then(function (r) { return r.json(); }).then(function (j) {
      return (j.results || []).map(function (x) { return { name: x.name + (x.admin1 ? ' (' + x.admin1 + ')' : ''), lat: x.latitude, lon: x.longitude }; });
    });
  }

  // ---------- analyse ----------
  function hoursOf(raw) {
    var h = raw.hourly, out = [];
    for (var i = 0; i < h.time.length; i++) {
      var t = h.time[i];
      out.push({ date: t.slice(0, 10), h: Number(t.slice(11, 13)), t: h.temperature_2m[i], app: h.apparent_temperature ? h.apparent_temperature[i] : h.temperature_2m[i],
        pp: h.precipitation_probability ? h.precipitation_probability[i] : 0, mm: h.precipitation ? h.precipitation[i] : 0,
        gust: h.wind_gusts_10m ? h.wind_gusts_10m[i] : 0, code: h.weather_code ? h.weather_code[i] : 0, rh: h.relative_humidity_2m ? h.relative_humidity_2m[i] : 0 });
    }
    return out;
  }
  function stats(hours, date, from, to) {
    var sel = hours.filter(function (x) { return x.date === date && x.h * 60 < to && (x.h + 1) * 60 > from; });
    if (!sel.length) return null;
    var avg = function (k) { return sel.reduce(function (s, x) { return s + x[k]; }, 0) / sel.length; };
    var max = function (k) { return Math.max.apply(null, sel.map(function (x) { return x[k]; })); };
    var z = function (n) { return n === 0 ? 0 : n; };
    return { app: z(Math.round(avg('app'))), t: z(Math.round(avg('t'))), tmin: z(Math.round(Math.min.apply(null, sel.map(function (x) { return x.t; })))), pp: Math.round(max('pp')), mm: Math.round(max('mm') * 10) / 10,
      gust: Math.round(max('gust')), rh: Math.round(max('rh')), code: sel[Math.floor(sel.length / 2)].code, from: from, to: to };
  }
  function outfit(t) {
    if (t < 4) return 'manteau chaud, bonnet et gants';
    if (t < 10) return 'manteau ou grosse veste';
    if (t < 16) return 'veste légère ou pull épais';
    if (t < 22) return 'chemise ou t-shirt avec une fine couche';
    return 'tenue légère, et de l’eau dans le sac';
  }
  function iconOf(code, gust) {
    if (code >= 95) return 'orage'; if (code >= 80 && code <= 82) return 'averse'; if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'neige';
    if (code >= 51 && code <= 67) return 'pluie'; if (code === 45 || code === 48) return 'brouillard';
    if (gust >= 55) return 'vent'; if (code <= 1) return 'soleil'; return 'nuageux';
  }
  var rainy = function (w) { return !!w && (w.pp >= 50 || w.mm >= 0.5); };

  function pickDay(now, cfg, dates) {
    var today = dateKey(now), nowMin = now.getHours() * 60 + now.getMinutes(), endE = toMin(cfg.evening) + cfg.dur;
    for (var i = 0; i < dates.length; i++) {
      var d = dates[i]; if (d < today) continue;
      if (cfg.days.indexOf(dow(d)) < 0) continue;
      if (d === today && nowMin > endE) continue;
      return { date: d, office: true };
    }
    return { date: dates.indexOf(today) >= 0 ? today : dates[0], office: false };
  }

  function analyze(raw, cfgIn, now) {
    var cfg = {}; Object.keys(DEFAULTS).forEach(function (k) { cfg[k] = cfgIn && cfgIn[k] != null ? cfgIn[k] : DEFAULTS[k]; });
    now = now || new Date();
    var hours = hoursOf(raw), dates = raw.daily.time.slice(), todayKey = dateKey(now);
    var pd = pickDay(now, cfg, dates), date = pd.date;
    var mf = toMin(cfg.morning), ef = toMin(cfg.evening);
    var M = stats(hours, date, mf, mf + cfg.dur), E = stats(hours, date, ef, ef + cfg.dur);
    if (!M || !E) return null;
    var di = dates.indexOf(date), rise = toMin(raw.daily.sunrise[di].slice(11, 16)), set = toMin(raw.daily.sunset[di].slice(11, 16));
    var day = hours.filter(function (x) { return x.date === date && x.h >= 6 && x.h <= 20; });
    var midRain = day.some(function (x) { return x.h > Math.ceil((mf + cfg.dur) / 60) && x.h < Math.floor(ef / 60) && (x.pp >= 50 || x.mm >= 0.5); });
    var rM = rainy(M), rE = rainy(E), maybeM = !rM && M.pp >= 30, maybeE = !rE && E.pp >= 30;
    var lowest = Math.min(M.app, E.app), highest = Math.max(M.app, E.app), gap = Math.abs(E.app - M.app);
    var eff = function (t) { return t + 4 + cfg.heat; }; // la marche réchauffe de ~4 degrés ; ta sensibilité décale encore
    var tipCold = outfit(eff(lowest));
    var alerts = [], flags = {}, tips = [], head, sub;

    // verglas : gel au sol possible et humidité ou précipitations
    var iceW = [M, E].filter(function (w) { return w.tmin <= 1 && (w.rh >= 80 || w.pp >= 20 || w.mm > 0); });
    if (iceW.length) {
      var when = iceW[0] === M ? 'ton trajet du matin' : 'ton trajet du soir';
      var iw = 'Gel annoncé (' + Math.min.apply(null, iceW.map(function (w) { return w.tmin; })) + ' °C) : le sol peut être glissant sur ' + (iceW.length === 2 ? 'tes deux trajets' : when) + '.';
      flags.ice = iw; alerts.push({ kind: 'verglas', text: iw });
    }
    var gust = Math.max(M.gust, E.gust);
    if (gust >= 50) { var wt = 'Rafales jusqu’à ' + gust + ' km/h : habille-toi coupe-vent.'; flags.wind = wt; alerts.push({ kind: 'vent', text: wt }); }
    var darkM = mf < rise, darkE = ef + cfg.dur > set;
    if (darkM || darkE) {
      var nt = darkM && darkE ? 'Il fera nuit au départ et au retour (soleil de ' + fmt(rise) + ' à ' + fmt(set) + ').' : darkM ? 'Il fera encore nuit à ton départ (lever du soleil à ' + fmt(rise) + ').' : 'Il fera nuit sur ton retour (coucher du soleil à ' + fmt(set) + ').';
      flags.night = nt; alerts.push({ kind: 'nuit', text: nt });
    }
    var rainWhen = rM && rE ? 'tes deux trajets' : rM ? 'ton trajet du matin' : 'ton trajet du soir';
    if (rM || rE) {
      var p = Math.max(rM ? M.pp : 0, rE ? E.pp : 0);
      flags.rain = 'Pluie probable sur ' + rainWhen + ' (' + p + ' %) : prends un parapluie ou une veste imperméable.';
      head = 'Un vrai temps de canard !';
      sub = flags.rain;
      tips.push('Parapluie ou imperméable');
    } else if (maybeM || maybeE) {
      sub = 'Une averse est possible ' + (maybeM && maybeE ? 'matin et soir' : maybeM ? 'le matin' : 'au retour') + ' (' + Math.max(M.pp, E.pp) + ' %) : un petit parapluie dans le sac suffira.';
      tips.push('Petit parapluie dans le sac');
    } else if (midRain) {
      sub = 'Il pleuvra en milieu de journée, mais pas sur tes trajets : laisse le parapluie.';
    }
    if (gap >= 7) {
      tips.push('Habille-toi en couches : ' + outfit(eff(lowest)) + ' le matin, une couche à retirer pour le retour (' + E.app + ' contre ' + M.app + ' °C)');
      head = head || (E.app > M.app ? 'Frais ce matin, doux ce soir.' : 'Doux ce matin, frais ce soir.');
      sub = (sub ? sub + ' ' : '') + 'Habille-toi en oignon, pas en glaçon : ' + outfit(eff(lowest)) + ', avec une couche facile à enlever.';
    } else {
      tips.push(tipCold.charAt(0).toUpperCase() + tipCold.slice(1));
      if (eff(lowest) < 4) { flags.cold = 'Ressenti de ' + lowest + ' °C sur tes trajets : ' + tipCold + '.'; head = head || 'Ça caille sous les plumes.'; }
      else if (eff(highest) >= 25) { flags.hot = 'Ressenti jusqu’à ' + highest + ' °C : ' + outfit(eff(highest)) + '.'; head = head || 'Ça chauffe sous les plumes.'; }
      sub = (sub ? sub + ' ' : '') + 'Tenue conseillée : ' + tipCold + '.';
    }
    if (flags.ice) sub = flags.ice + ' ' + (sub || '');
    head = head || (flags.ice ? 'Petits pas de canard !' : flags.night ? 'Pense à ta lampe.' : 'Rien d’inquiétant dehors.');
    var pack = [];
    if (rM || rE) pack.push('parapluie ou imperméable'); else if (maybeM || maybeE) pack.push('petit parapluie');
    pack.push(tipCold); if (gap >= 7) pack.push('une couche à retirer pour le retour');
    if (flags.night) pack.push('lampe ou gilet'); if (flags.wind) pack.push('coupe-vent'); if (flags.ice) pack.push('chaussures à semelle accrocheuse');
    var curNow = hours.filter(function (x) { return x.date === todayKey && x.h === now.getHours(); })[0];
    var icon = iconOf((curNow || M).code, curNow ? curNow.gust : M.gust);
    return { date: date, label: dayLabel(date, todayKey), office: pd.office, isToday: date === todayKey,
      M: M, E: E, mIcon: iconOf(M.code, M.gust), eIcon: iconOf(E.code, E.gust), icon: icon,
      head: head, sub: sub, tips: tips, pack: pack, alerts: alerts, flags: flags, midRain: midRain,
      rise: rise, set: set, hourly: day.map(function (x) { return { h: x.h, t: Math.round(x.t), pp: x.pp, mm: x.mm }; }),
      cfg: cfg, now: curNow ? Math.round(curNow.t) : null };
  }

  var api = { DEFAULTS: DEFAULTS, DAYS: DAYS, fetchForecast: fetchForecast, search: search, analyze: analyze, outfit: outfit, dateKey: dateKey, fmt: fmt, toMin: toMin };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WX = api;
})(typeof window !== 'undefined' ? window : globalThis);
