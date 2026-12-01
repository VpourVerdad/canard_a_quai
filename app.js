/* app.js : interface « Coin de Poche » (Gustave, bus et tram en temps réel, météo des trajets). Tout tourne dans le téléphone. */
(function () {
  'use strict';
  var NETS = {
    fb: { name: 'Fil Bleu', sub: 'Tours Métropole : bus et tram', data: 'data.json', rt: 'https://data.filbleu.fr/ws-tr/gtfs-rt/opendata/trip-updates', al: 'https://data.filbleu.fr/ws-tr/gtfs-rt/opendata/service-alerts', every: 0 },
    remi: { name: 'Rémi', sub: 'Centre-Val de Loire : cars interurbains (18, 28, 36, 37, 41, 45)', data: 'data-remi.json', rt: 'https://api.okina.fr/gateway/cvl/gtfsrt/trip-updates?useoriginalId=true', al: 'https://api.okina.fr/gateway/cvl/gtfsrt/alerts?useoriginalId=true', every: 28000 }
  };
  var REFRESH_MS = 15000;

  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  var norm = function (s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); };
  var hhmm = function (t) { return new Date(t * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); };

  var sh = function () { return S.sheet; };
  var S = {
    nets: {}, loading: false,
    favs: store.get('fb.favs', []), group: 'home',
    sheet: { open: false, mode: 'add', step: 0, net: 'fb', rq: '', ag: null, route: null, dir: null, stop: null, stopName: '', walk: 0, group: 'home', editId: null },
    undo: null, toastTimer: 0,
    view: 'home', set: store.get('cp.set', {}), wx: { raw: null, at: 0, locKey: '', err: null, loading: false, res: null, key: '' }, wxSearch: []
  };
  S.group = new Date().getHours() < 14 ? 'home' : 'work'; // matin : départ de la maison, après-midi : du travail

  // ---------- données (un jeu par réseau, chargé à la demande) ----------
  Object.keys(NETS).forEach(function (k) { S.nets[k] = { data: null, idx: null, stopName: {}, feed: null, fetchedAt: 0, err: null, loading: false, p: null, alerts: [], alertsAt: 0 }; });
  var N = function (k) { return S.nets[k || 'fb']; };
  function ensure(k) {
    var n = N(k);
    return n.p || (n.p = fetch(NETS[k].data).then(function (r) { if (!r.ok) throw new Error(NETS[k].data + ' ' + r.status); return r.json(); }).then(function (d) {
      n.data = d; n.idx = FB.buildIndex(d); d.stops.forEach(function (s) { n.stopName[s[0]] = s[1]; });
    }).catch(function (e) { n.p = null; throw e; }));
  }
  function used() {
    var u = {}; S.favs.forEach(function (f) { u[f.net || 'fb'] = 1; });
    if (sh().open && sh().mode === 'add' || sh().open && sh().mode === 'edit') u[sh().net] = 1;
    var k = Object.keys(u); return k.length ? k : ['fb'];
  }
  function refreshNet(k, force) {
    var n = N(k);
    if (n.loading || !n.data) return Promise.resolve();
    if (!force && n.fetchedAt && Date.now() - n.fetchedAt < NETS[k].every) return Promise.resolve();
    n.loading = true;
    var ctl = new AbortController(), to = setTimeout(function () { ctl.abort(); }, 12000);
    return fetch(NETS[k].rt, { cache: 'no-store', signal: ctl.signal })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then(function (b) { n.feed = FB.decodeFeed(new Uint8Array(b)); n.fetchedAt = Date.now(); n.err = null; })
      .catch(function (e) { n.err = e; })
      .then(function () { clearTimeout(to); n.loading = false; });
  }
  function loadAlerts(k) {
    var n = N(k); if (!n.data || Date.now() - n.alertsAt < 240000) return Promise.resolve();
    n.alertsAt = Date.now();
    return fetch(NETS[k].al, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then(function (b) { n.alerts = FB.decodeAlerts(new Uint8Array(b)); }).catch(function () { n.alertsAt = Date.now() - 180000; });
  }
  function refresh(force) {
    if (S.loading) return Promise.resolve();
    S.loading = true; $('#refresh').classList.add('spin');
    return Promise.all(used().map(function (k) { loadAlerts(k); return refreshNet(k, force === true); }))
      .then(function () { S.loading = false; setTimeout(function () { $('#refresh').classList.remove('spin'); }, 400); render(); });
  }

  // ---------- calculs ----------
  function route(i, k) { return N(k || sh().net).data.routes[i]; }
  function badge(r) {
    return '<span class="badge' + (r.t === 0 ? ' tram' : '') + '" style="background:' + esc(r.c) + ';color:' + esc(r.tc) + '">' + esc(r.n) + '</span>';
  }
  function info(f, now) {
    var n = N(f.net);
    if (!n.data) return 'wait';
    var di = n.idx.dir[f.route + '|' + f.d];
    if (di === undefined) return null;
    var d = n.data.dirs[di];
    var arr = FB.arrivalsFor(n.feed, n.data, n.idx, di, f.stop, now);
    return { di: di, dir: d, r: route(d.r, f.net), arr: arr, n: n };
  }
  function eta(s) {
    if (s <= 0) return { html: 'À quai', word: true };
    if (s < 60) return { html: s + '<small>s</small>' };
    var m = Math.floor(s / 60);
    if (s < 300) return { html: m + '<small>min ' + String(s % 60).padStart(2, '0') + '</small>' };
    return { html: m + '<small>min</small>' };
  }
  function mins(s) { return s < 60 ? '< 1 min' : Math.floor(s / 60) + ' min'; }

  // ---------- rendu des cartes (DOM persistant : les animations ne redémarrent pas à chaque seconde) ----------
  var FLAG = '<img class="flag" src="ui/panneau-arret.webp" alt="" width="60" height="107">';
  var POSE = { sleep: 'dodo', hop: 'saute', dock: 'dock', rush: 'course', lost: 'perdu', run: 'marche' };
  var TEMPLATE = '<div class="top"><span class="bdgw"></span><div class="meta"><div class="dest"></div><div class="stop"></div></div><button class="more" data-act="edit" aria-label="Modifier ce trajet">⋯</button></div>' +
    '<div class="main"><div class="eta"></div><div class="sub"></div></div>' +
    '<div class="track" aria-hidden="true"><div class="lane"><span class="duckwrap sleep"><span class="bubble"></span><span class="gslot"></span></span></div>' + FLAG + '</div>' +
    '<div class="next"></div><div class="missed"></div><button class="alertline" data-act="alert" hidden></button>';
  var REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var EGG = '<span class="egg"><svg viewBox="0 0 60 70" aria-hidden="true"><g class="b"><path d="M6 40 16 34 24 42 32 33 40 42 48 34 54 40C54 58 44 68 30 68 16 68 6 58 6 40Z" fill="#fff5e0" stroke="#d9c9a8" stroke-width="2"/></g><g class="t"><path d="M30 4C14 4 6 28 6 40L16 34 24 42 32 33 40 42 48 34 54 40C54 28 46 4 30 4Z" fill="#fff5e0" stroke="#d9c9a8" stroke-width="2"/></g></svg></span>';
  var TRAM = '<svg viewBox="0 0 96 43" aria-hidden="true"><path d="M2 32Q10 38 20 32T40 32T60 32T80 32T94 32V40H2Z" fill="#164292" opacity=".35"/><rect x="10" y="10" width="76" height="22" rx="7" fill="#164292"/><rect x="16" y="15" width="12" height="9" rx="2" fill="#fff"/><rect x="32" y="15" width="12" height="9" rx="2" fill="#fff"/><rect x="48" y="15" width="12" height="9" rx="2" fill="#fff"/><rect x="64" y="15" width="16" height="9" rx="2" fill="#fff"/><path d="M42 10 50 2H62" stroke="#24313D" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
  var PHRASES = ['Permis de conduire catégorie Coin.', 'Prochain arrêt : la mare.', 'Je suis à l\'heure, moi. Et toi ?', 'Le quotidien sans prise de bec.', 'Tout baigne dans la mare !'];
  var els = {}, lastSig = '';

  function cardEl(f) {
    var el = document.createElement('article'); el.className = 'card'; el.dataset.id = f.id; el.innerHTML = TEMPLATE; el._c = {};
    el.querySelector('.more').dataset.id = f.id; return el;
  }
  function flags(el) { return (el._fly ? ' fly' : '') + (el._hatch ? ' hatch' : ''); }
  function put(el, key, sel, html) { if (el._c[key] !== html) { el._c[key] = html; el.querySelector(sel).innerHTML = html; } }
  function cls(el, key, sel, v) { if (el._c[key] !== v) { el._c[key] = v; el.querySelector(sel).className = v; } }

  function updateCard(el, f, now) {
    var i = info(f, now), urgent = false, empty = false;
    if (i === 'wait') {
      put(el, 'bdg', '.bdgw', ''); put(el, 'dest', '.dest', NETS[f.net || 'fb'].name); put(el, 'stop', '.stop', 'On pêche les horaires…');
      put(el, 'eta', '.eta', ''); put(el, 'sub', '.sub', ''); put(el, 'next', '.next', ''); put(el, 'missed', '.missed', '');
      el.className = 'card empty' + flags(el); el.querySelector('.track').style.display = 'none'; el.querySelector('.next').style.display = 'none'; return;
    }
    if (!i) {
      put(el, 'bdg', '.bdgw', ''); put(el, 'dest', '.dest', 'Ligne introuvable'); put(el, 'stop', '.stop', 'Ce trajet n\'existe plus dans les données actuelles');
      put(el, 'eta', '.eta', ''); put(el, 'sub', '.sub', ''); put(el, 'next', '.next', ''); put(el, 'missed', '.missed', '');
      el.className = 'card empty' + flags(el); el.querySelector('.track').style.display = 'none'; el.querySelector('.next').style.display = 'none'; return;
    }
    el.querySelector('.track').style.display = '';
    var walkS = (f.walk || 0) * 60, arr = i.arr, pick = 0;
    if (walkS) { pick = arr.findIndex(function (a) { return a.t - now >= walkS - 20; }); if (pick < 0) pick = arr.length; }
    var a = arr[pick];
    put(el, 'bdg', '.bdgw', badge(i.r)); put(el, 'stop', '.stop', esc(i.n.stopName[f.stop] || f.stop));
    put(el, 'dest', '.dest', '→ ' + esc(a && a.head ? a.head : i.dir.h));
    var state = 'sleep', pct = 0.06, bubble = '', etaHtml, word = false, sub, nextHtml = '', missed = '';
    if (!a) {
      empty = true; etaHtml = '—'; word = true;
      sub = '<span>' + (arr.length ? 'Plus aucun passage utile' : 'Aucun passage annoncé. Mare déserte !') + '</span><span>' + (arr.length ? '' : 'Aucun passage prévu dans les 4 prochaines heures') + '</span>';
    } else {
      var s = Math.round(a.t - now), e = eta(s), leave = s - walkS;
      etaHtml = e.html; word = !!e.word; urgent = walkS ? leave <= 60 : s <= 120;
      sub = (s <= 0 ? '<span><b>À quai ! Coin-coin !</b></span>' : '<span>Arrivée à <b class="num">' + hhmm(a.t) + '</b></span>') + '<span>' +
        (a.sched ? '<em class="tag">Horaire prévu, Gustave attend encore au chaud</em>' : a.away === 0 ? 'Prochain arrêt du véhicule' : 'À ' + a.away + ' arrêt' + (a.away > 1 ? 's' : '') + ' d\'ici') + '</span>' +
        (walkS ? '<span class="leave' + (leave <= 60 ? ' now' : '') + '">' + (leave <= 0 ? 'Aux palmes ! Pars maintenant.' : 'Marche ' + f.walk + ' min · pars dans ' + (leave < 60 ? leave + ' s' : Math.floor(leave / 60) + ' min')) + '</span>' : '');
      nextHtml = arr.slice(pick + 1, pick + 4).map(function (x) { return '<span class="pill' + (x.sched ? ' sched' : '') + '">' + mins(x.t - now) + '</span>'; }).join('');
      if (pick > 0) missed = 'Trop tôt pour toi : passe dans ' + mins(arr[0].t - now);
      if (a.sched) { state = 'sleep'; }
      else if (walkS && leave <= 0 && s > 0) { state = 'rush'; bubble = 'Cours !'; pct = 0.94; }
      else if (s <= 0) { state = 'dock'; bubble = 'À quai !'; pct = 0.94; }
      else if (s < 60) { state = 'hop'; bubble = 'Coin-coin !'; pct = 0.94; }
      else { state = 'run'; pct = 0.06 + 0.88 * (1 - Math.min(s, 900) / 900); }
    }
    if (i.n.err) { state = 'lost'; bubble = ''; }
    el.className = 'card' + (urgent ? ' urgent' : '') + (empty ? ' empty' : '') + flags(el);
    put(el, 'eta', '.eta', etaHtml); cls(el, 'etac', '.eta', 'eta' + (word ? ' word' : ''));
    put(el, 'sub', '.sub', sub); put(el, 'next', '.next', nextHtml ? 'Puis ' + nextHtml : '');
    el.querySelector('.next').style.display = nextHtml ? '' : 'none'; put(el, 'missed', '.missed', esc(missed));
    var als = alertsOf(f, now), ab = el.querySelector('.alertline');
    ab.hidden = !als.length; if (als.length) { ab.dataset.id = f.id; var t = '⚠ ' + esc(alertText(als[0])) + (als.length > 1 ? ' (+' + (als.length - 1) + ')' : ''); if (ab._h !== t) { ab._h = t; ab.innerHTML = t; } }
    var dw = el.querySelector('.duckwrap'), bb = el.querySelector('.bubble');
    GUS.set(dw.querySelector('.gslot'), POSE[state]);
    cls(el, 'dw', '.duckwrap', 'duckwrap ' + state); dw.style.left = (pct * 100).toFixed(1) + '%';
    if (el._c.bub !== bubble) { el._c.bub = bubble; bb.textContent = bubble; bb.classList.toggle('on', !!bubble); }
    bb.classList.toggle('r', pct > 0.72);
    var egg = el.querySelector('.egg'); if (egg) egg.style.left = dw.style.left;
  }

  var HELLO = function (g) { return '<div class="hello"><img class="scene" src="ui/vide-aucun-trajet.webp" alt="Gustave devant un panneau d\'arrêt vide" width="322" height="148"><h2>' + (g === 'home' ? 'Départ de la maison' : 'Départ du travail') + '</h2><p>Mare vide ! Ajoute ton premier trajet : la ligne, la direction et l\'arrêt. Gustave guette ton bus. <b>Le quotidien sans prise de bec.</b></p><button class="primary" data-act="add">Ajouter un trajet</button></div>'; };

  // ---------- navigation ----------
  var VIEWS = ['home', 'bus', 'wx'];
  function go(v) {
    S.view = v; window.scrollTo(0, 0);
    if (v === 'wx') loadWx(false);
    render();
  }
  function chrome() {
    VIEWS.forEach(function (v) { $('#view-' + v).hidden = v !== S.view; document.body.classList.toggle('v-' + v, v === S.view); });
    document.querySelectorAll('#nav button').forEach(function (b) {
      var on = b.dataset.v === S.view, img = b.querySelector('img'), n = { home: 'accueil', bus: 'bus', wx: 'meteo' }[b.dataset.v];
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      var src = 'ui/nav-' + n + (on ? '-actif' : '-normal') + '.svg'; if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    });
    document.querySelectorAll('.mascot').forEach(function (m) { m.dataset.w = 54; if (!m._t) GUS.set(m, m.dataset.base || 'debout'); });
  }
  function setHtml(el, html) { if (el._h !== html) { el._h = html; el.innerHTML = html; } }

  // ---------- météo ----------
  var cfg = function () { return S.set; };
  var locOf = function () { return (S.set.loc && S.set.loc.lat != null) ? S.set.loc : WX.DEFAULTS.loc; };
  var locKey = function (l) { return l.lat + ',' + l.lon; };
  (function () { var c = store.get('cp.wx', null); if (c && c.raw && Date.now() - c.at < 6 * 3600e3) { S.wx.raw = c.raw; S.wx.at = c.at; S.wx.locKey = c.locKey; } })();
  function loadWx(force) {
    var w = S.wx, loc = locOf();
    if (w.loading) return Promise.resolve();
    if (!force && w.raw && w.locKey === locKey(loc) && Date.now() - w.at < 30 * 60e3) return Promise.resolve();
    w.loading = true;
    return WX.fetchForecast(loc).then(function (raw) { w.raw = raw; w.at = Date.now(); w.locKey = locKey(loc); w.err = null; w.key = ''; store.set('cp.wx', { raw: raw, at: w.at, locKey: w.locKey }); })
      .catch(function (e) { w.err = e; }).then(function () { w.loading = false; render(); });
  }
  function wxRes(now) {
    var w = S.wx; if (!w.raw || w.locKey !== locKey(locOf())) return null;
    var key = w.at + '|' + Math.floor(now / 60) + '|' + JSON.stringify(S.set);
    if (w.key !== key) { w.key = key; try { w.res = WX.analyze(w.raw, S.set, new Date(now * 1000)); } catch (e) { w.res = null; } }
    return w.res;
  }
  var wxIcon = function (k, alt) { return '<img src="ui/meteo-' + k + '.svg" alt="' + (alt || '') + '" width="24" height="24">'; };
  var ICONS = { soleil: 'Soleil', nuageux: 'Nuageux', pluie: 'Pluie', averse: 'Averses', orage: 'Orage', neige: 'Neige', brouillard: 'Brouillard', vent: 'Vent' };
  function rainTxt(w) { return w.pp >= 50 || w.mm >= 0.5 ? 'Pluie ' + w.pp + ' %' : w.pp >= 30 ? 'Averse possible' : 'Sec'; }
  function winCard(label, w, icon) {
    return '<div class="win"><div class="l">' + label + '</div><div class="n">' + w.app + ' °C</div><div class="r">' + wxIcon(icon, ICONS[icon]) + rainTxt(w) + '</div></div>';
  }

  // ---------- prochain départ ----------
  var EFFECT = { 1: 'Service interrompu', 2: 'Service réduit', 3: 'Retards importants', 4: 'Déviation', 6: 'Service modifié', 9: 'Arrêt déplacé' };
  var clean = function (s) { return String(s || '').replace(/Ouverture dans un nouvel onglet/g, '').replace(/\s+/g, ' ').trim(); };
  function alertText(al) { var h = clean(al.header), d = clean(al.desc); return h && d && d.indexOf(h) < 0 ? h + ' : ' + d : (d || h); }
  function alertsOf(f, now) { return FB.alertsFor(N(f.net).alerts, f.route, f.stop, now); }
  function allAlerts(now) {
    var out = [], seen = {};
    S.favs.forEach(function (f) { alertsOf(f, now).forEach(function (al) { var k = (f.net || 'fb') + al.id; if (!seen[k]) { seen[k] = 1; out.push({ al: al, net: f.net || 'fb', f: f }); } }); });
    return out;
  }
  function nextFor(f, now) {
    var i = info(f, now); if (!i || i === 'wait') return null;
    var walkS = (f.walk || 0) * 60, arr = i.arr, pick = 0;
    if (walkS) { pick = arr.findIndex(function (a) { return a.t - now >= walkS - 20; }); if (pick < 0) pick = arr.length; }
    var a = arr[pick]; if (!a) return { i: i, a: null };
    var s = Math.round(a.t - now); return { i: i, a: a, s: s, walkS: walkS, leave: s - walkS, f: f };
  }
  function focal(now) {
    var g = new Date(now * 1000).getHours() < 14 ? 'home' : 'work', best = null;
    var list = S.favs.filter(function (f) { return f.group === g; }); if (!list.length) list = S.favs;
    list.forEach(function (f) { var n = nextFor(f, now); if (n && n.a && (!best || n.leave < best.leave)) best = n; });
    return best;
  }

  // ---------- accueil ----------
  function renderHome(now) {
    var res = wxRes(now), fo = focal(now), ks = used(), netErr = ks.some(function (k) { return N(k).err && !N(k).feed; });
    var ctx = {}, d = new Date(now * 1000), hr = d.getHours() + d.getMinutes() / 60, pre = res && !res.isToday ? res.label + ' : ' : '';
    var AL = allAlerts(now);
    if (AL.length) ctx.alert = esc(alertText(AL[0].al).slice(0, 140)) + (AL.length > 1 ? ' (et ' + (AL.length - 1) + ' autre' + (AL.length > 2 ? 's' : '') + ')' : '') + '.';
    if (netErr) ctx.net = 'Pas de réseau : les horaires affichés peuvent être anciens.';
    if (fo && (fo.walkS ? fo.leave <= 60 : fo.s <= 120)) ctx.leave = fo.leave <= 0 && fo.walkS ? 'File maintenant : ton ' + esc(fo.i.r.n) + ' arrive dans ' + mins(fo.s) + '.' : 'Ton ' + esc(fo.i.r.n) + ' arrive dans ' + mins(fo.s) + '.';
    if (fo && !ctx.leave && fo.s > 0 && (fo.walkS ? fo.leave : fo.s) <= 600) ctx.soon = 'Ton ' + esc(fo.i.r.n) + ' passe dans ' + mins(fo.s) + (fo.walkS ? ' : pars dans ' + mins(Math.max(fo.leave, 0)) : '') + '.';
    $('#mare-matin').hidden = !(hr >= 4 && hr < 11);
    if (res) {
      ['ice', 'rain', 'cold', 'hot', 'wind', 'night'].forEach(function (k) { if (res.flags[k]) ctx[k] = pre + res.flags[k]; });
      if (res.office && res.isToday && hr < 9.5) ctx.morning = 'Départ prévu à ' + WX.fmt(WX.toMin(res.cfg.morning)) + ', retour vers ' + WX.fmt(WX.toMin(res.cfg.evening)) + '.';
      if (res.office && res.isToday) ctx.office = 'Jour de bureau : départ à ' + WX.fmt(WX.toMin(res.cfg.morning)) + ', retour vers ' + WX.fmt(WX.toMin(res.cfg.evening)) + '.';
      else if (!res.office) ctx.okWhy = 'Pas de jour de bureau dans les prochains jours. Profites-en pour flâner.';
    }
    var p = GUS.pick(ctx), hero = $('#hero');
    if (!hero._built) { hero._built = true; hero.innerHTML = '<div class="t"><h1></h1><p></p></div><span class="hslot" data-act="quack" data-base=""></span>'; }
    hero.querySelector('h1').textContent = p.line; hero.querySelector('p').textContent = p.why;
    var hs = hero.querySelector('.hslot'); hs.dataset.base = p.pose; hs.dataset.w = 118; if (!hs._t) GUS.set(hs, p.pose);
    hs.setAttribute('role', 'img'); hs.setAttribute('aria-label', 'Gustave');

    var al = [];
    if (res) res.alerts.forEach(function (x) { if (x.kind !== 'nuit' || !ctx.night) al.push(x); });
    var al2 = res ? res.alerts : [];
    setHtml($('#alerts-home'), (netErr ? '<img class="scene" src="ui/vide-pas-de-reseau.webp" alt="Gustave le bec dans l\'eau, sans réseau" width="319" height="150">' : '') + AL.map(function (x, i) { return '<button class="alert" data-act="alert" data-id="' + x.f.id + '" data-aid="' + esc(x.al.id) + '"><b aria-hidden="true">⚠</b><span><b>' + esc(EFFECT[x.al.effect] || 'Perturbation') + ' · ligne ' + esc(route(N(x.net).idx.dir[x.f.route + '|' + x.f.d] === undefined ? 0 : N(x.net).data.dirs[N(x.net).idx.dir[x.f.route + '|' + x.f.d]].r, x.net).n) + '</b><br>' + esc(alertText(x.al)) + '</span></button>'; }).join('') + al2.filter(function (x) { return x.kind === 'verglas' || x.kind === 'vent'; }).map(function (x) { return '<div class="alert"><b aria-hidden="true">⚠</b><span>' + esc(x.text) + '</span></div>'; }).join('') + (S.bannerMsgs || []).map(function (t) { return '<div class="alert"><b aria-hidden="true">⚠</b><span>' + esc(t) + '</span></div>'; }).join(''));

    var hb = '<h2>Prochain départ</h2>';
    if (!S.favs.length) hb += '<p class="hint">Aucun trajet enregistré. Ajoute ton bus ou ton tram pour voir ici le prochain départ.</p><button class="primary" data-act="addgo">Ajouter un trajet</button>';
    else if (!used().every(function (k) { return N(k).data; })) hb += '<p class="hint">Gustave pêche les horaires…</p>';
    else if (!fo) hb += '<img class="scene" src="ui/vide-service-termine.webp" alt="Gustave endormi sur un banc d\'arrêt" width="328" height="149"><p class="hint">Aucun passage utile pour le moment : service terminé ou pas encore commencé. Mare déserte !</p><button class="ghost more-l" data-act="view" data-v="bus">Voir mes trajets</button>';
    else {
      var e = eta(fo.s), f = fo.f;
      hb += '<div class="top"><span class="bdgw">' + badge(fo.i.r) + '</span><div class="meta"><div class="dest">→ ' + esc(fo.a.head || fo.i.dir.h) + '</div><div class="stop">' + esc(fo.i.n.stopName[f.stop] || f.stop) + '</div></div></div>' +
        '<div class="kv"><span class="big">' + e.html + '</span><span class="hint">' + (fo.walkS ? (fo.leave <= 0 ? 'Pars maintenant !' : 'Pars dans ' + (fo.leave < 60 ? fo.leave + ' s' : Math.floor(fo.leave / 60) + ' min')) + ' (marche ' + f.walk + ' min)' : 'Arrivée à ' + hhmm(fo.a.t)) + (fo.a.sched ? ' · horaire prévu' : '') + '</span></div>' +
        '<button class="ghost more-l" data-act="view" data-v="bus">Tous mes trajets</button>';
    }
    setHtml($('#home-bus'), hb);

    var hw = '<h2>Météo des trajets</h2>';
    if (!res) hw += '<p class="hint">' + (S.wx.err && !S.wx.raw ? 'Bec dans l’eau ! Impossible de récupérer la météo pour le moment.' : 'Gustave consulte les nuages…') + '</p>';
    else hw += '<p class="hint">' + esc(res.label) + (res.office ? '' : ' (hors jours de bureau)') + '</p><div class="row2">' + winCard('Matin · ' + WX.fmt(res.M.from), res.M, res.mIcon) + winCard('Soir · ' + WX.fmt(res.E.from), res.E, res.eIcon) + '</div><p class="hint" style="margin:0">À prévoir : ' + esc(res.pack.join(', ')) + '.</p><button class="ghost more-l" data-act="view" data-v="wx">Voir le détail</button>';
    setHtml($('#home-wx'), hw);
  }

  // ---------- onglet météo ----------
  function renderWx(now) {
    var res = wxRes(now), hero = $('#wx-hero');
    $('#wx-loc').textContent = locOf().name;
    if (!res) {
      hero.innerHTML = ''; hero._built = false;
      setHtml($('#wx-win'), ''); setHtml($('#wx-alerts'), '');
      setHtml($('#wx-day'), '<p class="hint">' + (S.wx.err && !S.wx.raw ? 'Bec dans l’eau ! Impossible de récupérer la météo. Vérifie ta connexion.' : 'Gustave consulte les nuages…') + '</p>');
      return;
    }
    var ctx = {}; ['ice', 'rain', 'cold', 'hot', 'wind', 'night'].forEach(function (k) { if (res.flags[k]) ctx[k] = res.flags[k]; });
    if (res.office) ctx.office = res.sub; ctx.okWhy = res.sub;
    var p = GUS.pick(ctx);
    if (!hero._built) { hero._built = true; hero.innerHTML = '<div class="t"><h1></h1><p></p></div><span class="hslot" data-act="quack" data-base=""></span>'; }
    hero.querySelector('h1').textContent = res.head; hero.querySelector('p').textContent = (res.isToday ? '' : res.label + ' · ') + res.sub;
    var hs = hero.querySelector('.hslot'); hs.dataset.base = p.pose; hs.dataset.w = 118; if (!hs._t) GUS.set(hs, p.pose);
    setHtml($('#wx-alerts'), res.alerts.map(function (x) { return '<div class="alert"><b aria-hidden="true">⚠</b><span>' + esc(x.text) + '</span></div>'; }).join(''));
    setHtml($('#wx-win'), winCard('Matin · ' + WX.fmt(res.M.from) + ' à ' + WX.fmt(res.M.to), res.M, res.mIcon) + winCard('Soir · ' + WX.fmt(res.E.from) + ' à ' + WX.fmt(res.E.to), res.E, res.eIcon));
    var mn = -2, mx = 30, onH = function (h) { return (h * 60 < res.M.to && (h + 1) * 60 > res.M.from) || (h * 60 < res.E.to && (h + 1) * 60 > res.E.from); };
    var bars = res.hourly.map(function (x) { return '<div class="c' + (onH(x.h) ? ' on' : '') + '"><i style="height:' + Math.max(6, Math.round((Math.min(mx, Math.max(mn, x.t)) - mn) / (mx - mn) * 100)) + '%"></i>' + (x.pp >= 50 ? '<b>●</b>' : '') + '</div>'; }).join('');
    var ax = res.hourly.map(function (x) { return '<span>' + (x.h % 2 ? '' : x.h) + '</span>'; }).join('');
    setHtml($('#wx-day'), '<h2>' + esc(res.label) + ' heure par heure</h2><p class="hint" style="margin:0">Températures ressenties en barres ; tes trajets sont surlignés ; ● = pluie probable.</p><div class="bars" role="img" aria-label="Températures par heure">' + bars + '</div><div class="ax">' + ax + '</div>' +
      '<div class="sun"><span>Lever du soleil : ' + WX.fmt(res.rise) + '</span><span>Coucher : ' + WX.fmt(res.set) + '</span></div>' +
      '<h2 style="margin-top:6px">À emporter</h2><ul style="margin:0;padding-left:18px;line-height:1.5">' + res.pack.map(function (t) { return '<li>' + esc(t.charAt(0).toUpperCase() + t.slice(1)) + '</li>'; }).join('') + '</ul>');
  }

  function render() {
    var now = Date.now() / 1000, g = S.group;
    chrome();
    ['home', 'work'].forEach(function (k) {
      var t = $('#tab-' + k), n = S.favs.filter(function (f) { return f.group === k; }).length;
      t.setAttribute('aria-selected', String(k === g)); t.querySelector('.count').textContent = n ? '· ' + n : '';
    });
    var ready = used().every(function (k) { return !!N(k).data; });
    document.body.classList.toggle('ready', ready);
    if (S.view === 'home') renderHome(now);
    else if (S.view === 'wx') renderWx(now);
    if (!ready) { status(now); return; }
    var list = S.favs.filter(function (f) { return f.group === g; });
    var sig = g + '|' + list.map(function (f) { return f.id; }).join(',');
    if (sig !== lastSig) {
      var box = $('#list'); box.innerHTML = ''; els = {};
      if (!list.length) box.innerHTML = HELLO(g);
      list.forEach(function (f) {
        var el = els[f.id] = cardEl(f); box.appendChild(el);
        if (S.hatch === f.id && !REDUCED) {
          el._hatch = true; el.querySelector('.lane').insertAdjacentHTML('beforeend', EGG);
          var w = el.querySelector('.duckwrap'); w.style.transition = 'none'; setTimeout(function () { w.style.transition = ''; }, 1200);
          setTimeout(function () { el._hatch = false; var e = el.querySelector('.egg'); if (e) e.remove(); el.classList.remove('hatch'); }, 1200);
        }
      });
      S.hatch = null;
      lastSig = sig;
    }
    if (S.view === 'bus') list.forEach(function (f) { updateCard(els[f.id], f, now); });
    status(now);
  }
  function status(now) {
    var dot = $('#dot'), t = $('#fresh'), banner = [], ks = used(), many = ks.length > 1;
    var errs = ks.filter(function (k) { return N(k).err; }), got = ks.filter(function (k) { return N(k).fetchedAt; });
    var age = got.length ? Math.round((Date.now() - Math.min.apply(null, got.map(function (k) { return N(k).fetchedAt; }))) / 1000) : null;
    dot.className = 'dot';
    if (errs.length && !got.length) { dot.classList.add('off'); t.textContent = 'Pas de réseau, on patauge !'; }
    else if (errs.length) { dot.classList.add('off'); t.textContent = (many ? errs.map(function (k) { return NETS[k].name; }).join(', ') + ' : ' : '') + 'pas de réseau, on patauge ! · données de il y a ' + age + ' s'; }
    else if (age == null) { t.textContent = 'On pêche les horaires…'; }
    else { if (age > 60) dot.classList.add('late'); t.textContent = 'Temps réel · mis à jour il y a ' + age + ' s'; }
    var d = new Date(), today = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    ks.forEach(function (k) {
      var n = N(k), nm = NETS[k].name;
      if (n.feed && n.feed.timestamp && now - n.feed.timestamp > 180) banner.push(nm + ' n\'a pas actualisé ses données depuis ' + Math.round((now - n.feed.timestamp) / 60) + ' min.');
      if (n.feed && n.data && FB.matchRatio(n.feed, n.data) < 0.5) banner.push(nm + ' : la liste des lignes embarquée ne correspond plus au réseau (mise à jour des données en attente).');
      if (n.data && Number(n.data.end) < today) banner.push(nm + ' : les horaires embarqués sont périmés (fin ' + n.data.end + ').');
    });
    S.bannerMsgs = banner;
    var b = $('#banner'); b.hidden = !banner.length; b.textContent = banner.join(' ');
  }

  // ---------- feuille d'ajout / modification ----------
  function openSheet(mode, fav) {
    var s = sh(); s.open = true; s.mode = mode;
    if (mode === 'edit') {
      var n = N(fav.net); s.net = fav.net || 'fb';
      s.editId = fav.id; s.step = 4; s.stop = fav.stop; s.stopName = n.stopName[fav.stop] || fav.stop; s.walk = fav.walk || 0; s.group = fav.group;
      s.dir = n.idx.dir[fav.route + '|' + fav.d]; s.route = s.dir === undefined ? null : n.data.dirs[s.dir].r;
    } else { s.editId = null; s.step = 0; s.net = 'fb'; s.rq = ''; s.ag = null; s.route = s.dir = s.stop = null; s.walk = 0; s.group = S.group; }
    renderSheet(); $('#scrim').classList.add('on'); $('#sheet').classList.add('on'); document.body.style.overflow = 'hidden';
  }
  function closeSheet() { sh().open = false; $('#scrim').classList.remove('on'); $('#sheet').classList.remove('on'); document.body.style.overflow = ''; }

  function renderSheet() {
    var s = sh();
    if (s.mode === 'wset') return renderWxSet();
    if (s.mode === 'alert') return renderAlertSheet();
    var body = $('#sheet-body'), title = $('#sheet-title'), back = $('#sheet-back'), D = N(s.net).data;
    back.hidden = s.mode === 'edit' || s.step === 0;
    if (s.step === 0) {
      title.textContent = 'Quel réseau ?';
      body.innerHTML = Object.keys(NETS).map(function (k) { return '<button class="choice" data-act="net" data-k="' + k + '"><b>' + esc(NETS[k].name) + '</b><span>' + esc(NETS[k].sub) + '</span></button>'; }).join('');
      return;
    }
    if (!D) {
      title.textContent = NETS[s.net].name;
      body.innerHTML = '<p class="hint">On pêche les horaires…</p>';
      ensure(s.net).then(function () { if (sh().open) renderSheet(); refresh(); }).catch(function () { body.innerHTML = '<p class="hint">Impossible de charger les horaires de ' + esc(NETS[s.net].name) + '. Vérifie ta connexion.</p>'; });
      return;
    }
    if (s.step === 1 && s.net === 'fb') {
      title.textContent = 'Quelle ligne ?';
      body.innerHTML = '<div class="grid">' + D.routes.map(function (r, i) {
        return D.dirs.some(function (d) { return d.r === i; }) ? '<button class="rb" data-act="route" data-i="' + i + '">' + badge(r) + '<span class="t">' + esc(r.l) + '</span></button>' : '';
      }).join('') + '</div>';
    } else if (s.step === 1) {
      title.textContent = 'Quelle ligne ?';
      body.innerHTML = '<input type="search" id="rq" placeholder="Numéro, ville, destination…" autocomplete="off" aria-label="Rechercher une ligne" value="' + esc(s.rq) + '">' +
        '<div class="chips"><button data-act="ag" data-a="" aria-pressed="' + (s.ag === null) + '">Tous</button>' + (D.agencies || []).map(function (g, i) { return '<button data-act="ag" data-a="' + i + '" aria-pressed="' + (s.ag === i) + '">' + esc(g[1].replace('Rémi ', '')) + '</button>'; }).join('') + '</div>' +
        '<div class="stops" id="routelist"></div>';
      fillRoutes();
    } else if (s.step === 2) {
      title.textContent = 'Quelle direction ?';
      body.innerHTML = D.dirs.map(function (d, i) { return d.r === s.route ? '<button class="choice" data-act="dir" data-i="' + i + '"><b>Vers ' + esc(d.h) + '</b><span>' + esc(route(s.route).l) + '</span></button>' : ''; }).join('');
    } else if (s.step === 3) {
      title.textContent = 'Quel arrêt ?';
      body.innerHTML = '<input type="search" id="q" placeholder="Rechercher un arrêt" autocomplete="off" aria-label="Rechercher un arrêt"><div class="stops" id="stoplist"></div>';
      fillStops('');
    } else {
      var f = { net: s.net, route: route(s.route).id, d: D.dirs[s.dir].d, stop: s.stop };
      title.textContent = s.mode === 'edit' ? 'Modifier le trajet' : 'Dernière étape';
      var i = info(f, Date.now() / 1000), prev = '';
      if (i) {
        var now = Date.now() / 1000;
        prev = i.arr.length ? 'Prochains passages : <b>' + i.arr.slice(0, 3).map(function (a) { return mins(a.t - now) + (a.sched ? ' (prévu)' : ''); }).join('</b>, <b>') + '</b>' : 'Aucun passage prévu pour le moment (normal si le service est terminé).';
      }
      body.innerHTML =
        '<div class="recap">' + badge(route(s.route)) + '<div class="meta"><div class="dest">→ ' + esc(D.dirs[s.dir].h) + '</div><div class="stop">' + esc(s.stopName) + '</div></div></div>' +
        (prev ? '<div class="preview">' + prev + '</div>' : '') +
        '<div class="field"><span class="l">Temps de marche jusqu\'à l\'arrêt</span><div class="stepper"><button data-act="walk" data-d="-1" aria-label="Moins une minute">−</button><output id="walk">' + (s.walk ? s.walk + ' min' : 'Aucun') + '</output><button data-act="walk" data-d="1" aria-label="Plus une minute">+</button></div>' +
        '<span class="hint">Facultatif. L\'appli te dit quand partir et ignore les passages que tu ne peux plus attraper.</span></div>' +
        '<div class="field"><span class="l">Départ depuis</span><div class="seg"><button data-act="setgroup" data-g="home" aria-selected="' + (s.group === 'home') + '">Maison</button><button data-act="setgroup" data-g="work" aria-selected="' + (s.group === 'work') + '">Travail</button></div></div>' +
        '<button class="primary" data-act="save">' + (s.mode === 'edit' ? 'Enregistrer' : 'Ajouter') + '</button>' +
        (s.mode === 'edit' ? '<button class="danger" data-act="del">Supprimer ce trajet</button>' : '');
    }
    body.scrollTop = 0;
  }
  function fmtDate(t) { return t ? new Date(t * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : ''; }
  function renderAlertSheet() {
    var s = sh(), n = N(s.alertNet), al = n.alerts.filter(function (x) { return x.id === s.alertId; })[0], body = $('#sheet-body');
    $('#sheet-back').hidden = true; $('#sheet-title').textContent = al ? (EFFECT[al.effect] || 'Perturbation') : 'Alerte';
    if (!al) { body.innerHTML = '<p class="hint">Cette alerte n\'est plus d\'actualité.</p>'; return; }
    var per = al.periods[0] || [0, 0], when = per[0] || per[1] ? 'Valable ' + (per[0] ? 'du ' + fmtDate(per[0]) + ' ' : '') + (per[1] ? 'jusqu\'au ' + fmtDate(per[1]) : '') : '';
    var routes = al.routes.slice(0, 4).join(', ');
    body.innerHTML = '<h3 class="set-h" style="margin-top:0">' + esc(clean(al.header)) + '</h3><p style="line-height:1.5;white-space:pre-line">' + esc(String(al.desc || '').replace(/Ouverture dans un nouvel onglet/g, '').trim()) + '</p>' +
      (when ? '<p class="hint">' + esc(when) + '.</p>' : '') + (al.url ? '<p><a href="' + esc(al.url) + '" target="_blank" rel="noopener" class="ghost">Voir sur le site du réseau</a></p>' : '') + '<button class="primary" data-act="close">Fermer</button>';
  }
  function setSet(p) { S.set = Object.assign({}, S.set, p); store.set('cp.set', S.set); S.wx.key = ''; render(); }
  function renderWxSet() {
    var c = Object.assign({}, WX.DEFAULTS, S.set), body = $('#sheet-body'), names = [['L', 1], ['M', 2], ['M', 3], ['J', 4], ['V', 5], ['S', 6], ['D', 0]];
    $('#sheet-title').textContent = 'Réglages météo'; $('#sheet-back').hidden = true;
    body.innerHTML =
      '<p class="set-h">Lieu</p><div class="field"><span class="hint">Prévisions pour : <b>' + esc(c.loc.name) + '</b></span><input type="search" id="wloc" placeholder="Chercher une ville" autocomplete="off" aria-label="Chercher une ville"><div class="stops" id="wlocres"></div></div>' +
      '<p class="set-h">Jours de bureau</p><div class="opt" role="group" aria-label="Jours de bureau">' + names.map(function (n) { return '<button data-act="wday" data-d="' + n[1] + '" aria-pressed="' + (c.days.indexOf(n[1]) >= 0) + '" aria-label="' + WX.DAYS[n[1]] + '">' + WX.DAYS[n[1]].slice(0, 3) + '.</button>'; }).join('') + '</div>' +
      '<p class="set-h">Tes trajets</p><div class="field"><label for="wm">Départ le matin</label><input type="time" id="wm" value="' + c.morning + '"></div><div class="field"><label for="we">Départ le soir</label><input type="time" id="we" value="' + c.evening + '"></div>' +
      '<div class="field"><span class="l">Durée porte à porte</span><div class="stepper"><button data-act="wdur" data-d="-5" aria-label="Moins cinq minutes">−</button><output id="wdur">' + c.dur + ' min</output><button data-act="wdur" data-d="5" aria-label="Plus cinq minutes">+</button></div><span class="hint">Marche et transport compris : l\'appli regarde la météo sur cette durée.</span></div>' +
      '<p class="set-h">Ta sensibilité à la chaleur</p><div class="opt" role="group" aria-label="Sensibilité à la chaleur">' + [[3, 'J\'ai vite chaud'], [0, 'Normale'], [-3, 'Je suis frileux']].map(function (h) { return '<button data-act="wheat" data-v="' + h[0] + '" aria-pressed="' + (c.heat === h[0]) + '">' + h[1] + '</button>'; }).join('') + '</div>' +
      '<button class="primary" data-act="close">Terminé</button>';
  }
  var locT = 0;
  function fillRoutes() {
    var s = sh(), D = N(s.net).data, nq = norm(s.rq.trim()), out = '';
    D.routes.forEach(function (r, i) {
      if (!D.dirs.some(function (d) { return d.r === i; })) return;
      if (s.ag !== null && r.a !== s.ag) return;
      if (nq && norm(r.n + ' ' + r.l).indexOf(nq) < 0) return;
      out += '<button data-act="route" data-i="' + i + '" class="rrow">' + badge(r) + '<span>' + esc(r.l) + '</span></button>';
    });
    $('#routelist').innerHTML = out || '<p class="hint">Aucune ligne ne correspond.</p>';
  }
  function fillStops(q) {
    var s = sh(), D = N(s.net).data, d = D.dirs[s.dir], nq = norm(q.trim()), out = '';
    d.s.forEach(function (si, n) {
      var name = D.stops[si][1];
      if (!nq || norm(name).indexOf(nq) >= 0) out += '<button data-act="stop" data-si="' + si + '"><i>' + (n + 1) + '</i><span>' + esc(name) + '</span></button>';
    });
    $('#stoplist').innerHTML = out || '<p class="hint">Aucun arrêt ne correspond.</p>';
  }

  function save() {
    var s = sh(), D = N(s.net).data;
    var f = { id: s.editId || String(Date.now()), net: s.net, route: route(s.route).id, d: D.dirs[s.dir].d, stop: s.stop, walk: s.walk, group: s.group };
    if (s.mode === 'add' && S.favs.some(function (x) { return (x.net || 'fb') === f.net && x.route === f.route && x.d === f.d && x.stop === f.stop && x.group === f.group; })) { toast('Ce trajet existe déjà.'); return; }
    if (s.mode === 'edit') S.favs = S.favs.map(function (x) { return x.id === f.id ? f : x; }); else S.favs.push(f);
    store.set('fb.favs', S.favs); S.group = f.group; if (s.mode === 'add') { S.hatch = f.id; toast('Trajet ajouté à la mare !'); } closeSheet(); render();
  }
  function del() {
    var id = sh().editId, old = S.favs.slice();
    var el = els[id];
    function done() {
      S.favs = S.favs.filter(function (x) { return x.id !== id; }); store.set('fb.favs', S.favs); render();
      toast('Trajet supprimé. Bonne migration !', function () { S.favs = old; store.set('fb.favs', old); render(); });
    }
    closeSheet();
    if (el && !REDUCED) { el._fly = true; el.classList.add('fly'); setTimeout(done, 450); } else done();
  }
  function toast(msg, undo) {
    S.undo = undo || null; $('#toast-msg').textContent = msg; $('#toast-btn').hidden = !undo; $('#toast').classList.add('on');
    clearTimeout(S.toastTimer); S.toastTimer = setTimeout(function () { $('#toast').classList.remove('on'); }, 5000);
  }

  // ---------- coin-coin (synthétisé, uniquement quand tu touches Gustave) ----------
  function quackPose() {
    document.querySelectorAll('.mascot, .hslot, .hello .big').forEach(function (u) {
      GUS.set(u, 'coincoin'); clearTimeout(u._t);
      u._t = setTimeout(function () { u._t = 0; GUS.set(u, u.dataset.base || 'perdu'); }, 1000);
    });
  }
  var coin = null;
  function quack() {
    quackPose();
    try {
      coin = coin || new Audio('assets/coin.mp3'); coin.currentTime = 0;
      var p = coin.play(); if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  // ---------- phrases secrètes et Grand Coinducteur (5 touches en 3 s) ----------
  var taps = [];
  function tapDuck(el) {
    var t = Date.now(); taps = taps.filter(function (x) { return t - x < 3000; }); taps.push(t);
    if (taps.length < 5) return false;
    taps = []; S.cond = true; document.body.classList.add('conducteur');
    say(el, 'Terminus : tout le monde descend dans la mare !');
    if (!REDUCED) { var d = document.createElement('div'); d.id = 'tram'; d.innerHTML = TRAM; document.body.appendChild(d); document.body.classList.add('tramming'); setTimeout(function () { d.remove(); document.body.classList.remove('tramming'); }, 3600); }
    return true;
  }
  var sayT = 0;
  function say(el, msg) {
    var b = $('#say'); if (!b) { b = document.createElement('div'); b.id = 'say'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
    var r = el.getBoundingClientRect(); b.textContent = msg; b.className = 'on';
    var w = Math.min(240, window.innerWidth - 24); b.style.width = 'max-content'; b.style.maxWidth = w + 'px';
    var bw = b.offsetWidth, left = Math.max(12, Math.min(window.innerWidth - bw - 12, r.left + r.width / 2 - bw / 2));
    b.style.left = left + 'px'; b.style.top = (r.bottom + 10) + 'px'; b.style.setProperty('--tail', (r.left + r.width / 2 - left) + 'px');
    clearTimeout(sayT); sayT = setTimeout(function () { b.className = ''; }, 3200);
  }
  function whisper(el) { say(el, PHRASES[Math.floor(Math.random() * PHRASES.length)]); }

  // ---------- événements ----------
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-act]'); if (!el) return;
    var a = el.dataset.act, s = sh();
    if (S.cond && a !== 'quack' && a !== 'refresh') { S.cond = false; document.body.classList.remove('conducteur'); }
    if (a === 'group') { S.group = el.dataset.g; render(); }
    else if (a === 'refresh') { quack(); if (!tapDuck(el) && Math.random() < 0.25) whisper(el); refresh(true); }
    else if (a === 'quack') { quack(); if (!tapDuck(el)) whisper(el); }
    else if (a === 'alert') {
      var fv = S.favs.filter(function (x) { return x.id === el.dataset.id; })[0]; if (!fv) return;
      var net = fv.net || 'fb', list = alertsOf(fv, Date.now() / 1000), pick = list.filter(function (x) { return x.id === el.dataset.aid; })[0] || list[0]; if (!pick) return;
      var s3 = sh(); s3.open = true; s3.mode = 'alert'; s3.alertNet = net; s3.alertId = pick.id; renderSheet(); $('#scrim').classList.add('on'); $('#sheet').classList.add('on'); document.body.style.overflow = 'hidden';
    }
    else if (a === 'view') go(el.dataset.v);
    else if (a === 'addgo') { S.view = 'bus'; render(); openSheet('add'); }
    else if (a === 'wxset') { var s2 = sh(); s2.open = true; s2.mode = 'wset'; renderSheet(); $('#scrim').classList.add('on'); $('#sheet').classList.add('on'); document.body.style.overflow = 'hidden'; }
    else if (a === 'wday') { var c0 = Object.assign({}, WX.DEFAULTS, S.set), d0 = Number(el.dataset.d), ds = c0.days.slice(), ix = ds.indexOf(d0); if (ix >= 0) ds.splice(ix, 1); else ds.push(d0); setSet({ days: ds }); renderWxSet(); }
    else if (a === 'wheat') { setSet({ heat: Number(el.dataset.v) }); renderWxSet(); }
    else if (a === 'wdur') { var c1 = Object.assign({}, WX.DEFAULTS, S.set); setSet({ dur: Math.max(15, Math.min(120, c1.dur + Number(el.dataset.d))) }); $('#wdur').textContent = Object.assign({}, WX.DEFAULTS, S.set).dur + ' min'; }
    else if (a === 'wloc') { var l = S.wxSearch[Number(el.dataset.i)]; if (l) { setSet({ loc: l }); loadWx(true); renderWxSet(); } }
    else if (a === 'add') openSheet('add');
    else if (a === 'edit') openSheet('edit', S.favs.filter(function (f) { return f.id === el.dataset.id; })[0]);
    else if (a === 'close') closeSheet();
    else if (a === 'net') { s.net = el.dataset.k; s.step = 1; s.rq = ''; s.ag = null; renderSheet(); }
    else if (a === 'ag') { s.ag = el.dataset.a === '' ? null : Number(el.dataset.a); renderSheet(); }
    else if (a === 'back') { s.step = Math.max(0, s.step - 1); renderSheet(); }
    else if (a === 'route') { s.route = Number(el.dataset.i); s.step = 2; renderSheet(); }
    else if (a === 'dir') { s.dir = Number(el.dataset.i); s.step = 3; renderSheet(); }
    else if (a === 'stop') { var si = Number(el.dataset.si); var D = N(s.net).data; s.stop = D.stops[si][0]; s.stopName = D.stops[si][1]; s.step = 4; renderSheet(); }
    else if (a === 'walk') { s.walk = Math.max(0, Math.min(30, s.walk + Number(el.dataset.d))); $('#walk').textContent = s.walk ? s.walk + ' min' : 'Aucun'; }
    else if (a === 'setgroup') { s.group = el.dataset.g; renderSheet(); }
    else if (a === 'save') save();
    else if (a === 'del') del();
    else if (a === 'undo') { if (S.undo) S.undo(); S.undo = null; $('#toast').classList.remove('on'); }
  });
  document.addEventListener('change', function (ev) {
    if (ev.target.id === 'wm' && ev.target.value) setSet({ morning: ev.target.value });
    if (ev.target.id === 'we' && ev.target.value) setSet({ evening: ev.target.value });
  });
  document.addEventListener('input', function (ev) {
    if (ev.target.id === 'wloc') {
      clearTimeout(locT); var q = ev.target.value.trim(); if (q.length < 2) { $('#wlocres').innerHTML = ''; return; }
      locT = setTimeout(function () { WX.search(q).then(function (r) { S.wxSearch = r; var box = $('#wlocres'); if (box) box.innerHTML = r.length ? r.map(function (x, i) { return '<button data-act="wloc" data-i="' + i + '"><span>' + esc(x.name) + '</span></button>'; }).join('') : '<p class="hint">Aucune ville trouvée.</p>'; }).catch(function () { var box = $('#wlocres'); if (box) box.innerHTML = '<p class="hint">Recherche impossible hors connexion.</p>'; }); }, 300);
    } if (ev.target.id === 'q') fillStops(ev.target.value); if (ev.target.id === 'rq') { sh().rq = ev.target.value; fillRoutes(); } });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && sh().open) closeSheet(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { refresh(); loadWx(false); render(); } });
  window.addEventListener('online', refresh);

  // ---------- démarrage ----------
  render();
  GUS.preload();
  Promise.all(used().map(ensure)).then(function () {
    var cur = S.favs.filter(function (f) { return f.group === S.group; }).length;
    if (!cur && S.favs.length) S.group = S.favs[0].group;
    render(); loadWx(false); return refresh(true);
  }).catch(function (e) {
    $('#banner').hidden = false; $('#banner').textContent = 'Impossible de charger les horaires (' + e.message + ').';
  });
  setInterval(render, 1000);
  setInterval(function () { if (document.visibilityState === 'visible') { refresh(); loadWx(false); } }, REFRESH_MS);
  if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (e) {} }
  window.__FB = S; // pratique pour le débogage
})();
