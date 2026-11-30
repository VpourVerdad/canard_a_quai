/* app.js : interface « Canard à quai ».
   Flux temps réel : GTFS-RT trip-updates de Fil Bleu (open data). Tout tourne dans le téléphone. */
(function () {
  'use strict';
  var NETS = {
    fb: { name: 'Fil Bleu', sub: 'Tours Métropole : bus et tram', data: 'data.json', rt: 'https://data.filbleu.fr/ws-tr/gtfs-rt/opendata/trip-updates', every: 0 },
    remi: { name: 'Rémi', sub: 'Centre-Val de Loire : cars interurbains (18, 28, 36, 37, 41, 45)', data: 'data-remi.json', rt: 'https://api.okina.fr/gateway/cvl/gtfsrt/trip-updates?useoriginalId=true', every: 28000 }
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
    undo: null, toastTimer: 0
  };
  S.group = new Date().getHours() < 14 ? 'home' : 'work'; // matin : départ de la maison, après-midi : du travail

  // ---------- données (un jeu par réseau, chargé à la demande) ----------
  Object.keys(NETS).forEach(function (k) { S.nets[k] = { data: null, idx: null, stopName: {}, feed: null, fetchedAt: 0, err: null, loading: false, p: null }; });
  var N = function (k) { return S.nets[k || 'fb']; };
  function ensure(k) {
    var n = N(k);
    return n.p || (n.p = fetch(NETS[k].data).then(function (r) { if (!r.ok) throw new Error(NETS[k].data + ' ' + r.status); return r.json(); }).then(function (d) {
      n.data = d; n.idx = FB.buildIndex(d); d.stops.forEach(function (s) { n.stopName[s[0]] = s[1]; });
    }).catch(function (e) { n.p = null; throw e; }));
  }
  function used() {
    var u = {}; S.favs.forEach(function (f) { u[f.net || 'fb'] = 1; });
    if (sh().open) u[sh().net] = 1;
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
  function refresh(force) {
    if (S.loading) return Promise.resolve();
    S.loading = true; $('#refresh').classList.add('spin');
    return Promise.all(used().map(function (k) { return refreshNet(k, force === true); }))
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
  var FLAG = '<img class="flag" src="assets/panneau-arret.svg" alt="">';
  var CAM = '25 30 470 412', POSE = { sleep: 'd-dort', hop: 'd-saute', rush: 'd-cours', lost: 'd-perdu', run: 'd-seul' };
  var DUCK = '<svg class="duck" viewBox="' + CAM + '" aria-hidden="true"><use class="f-main" href="#d-dort"/><use class="f-a" href="#d-marche-a"/><use class="f-b" href="#d-marche-b"/></svg>';
  var TEMPLATE = '<div class="top"><span class="bdgw"></span><div class="meta"><div class="dest"></div><div class="stop"></div></div><button class="more" data-act="edit" aria-label="Modifier ce trajet">⋯</button></div>' +
    '<div class="main"><div class="eta"></div><div class="sub"></div></div>' +
    '<div class="track" aria-hidden="true"><div class="lane"><span class="duckwrap sleep"><span class="bubble"></span>' + DUCK + '</span></div>' + FLAG + '</div>' +
    '<div class="next"></div><div class="missed"></div>';
  var REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var EGG = '<span class="egg"><svg viewBox="0 0 60 70" aria-hidden="true"><g class="b"><path d="M6 40 16 34 24 42 32 33 40 42 48 34 54 40C54 58 44 68 30 68 16 68 6 58 6 40Z" fill="#fff5e0" stroke="#d9c9a8" stroke-width="2"/></g><g class="t"><path d="M30 4C14 4 6 28 6 40L16 34 24 42 32 33 40 42 48 34 54 40C54 28 46 4 30 4Z" fill="#fff5e0" stroke="#d9c9a8" stroke-width="2"/></g></svg></span>';
  var TRAM = '<svg viewBox="0 0 96 43" aria-hidden="true"><path d="M2 32Q10 38 20 32T40 32T60 32T80 32T94 32V40H2Z" fill="#164292" opacity=".35"/><rect x="10" y="10" width="76" height="22" rx="7" fill="#164292"/><rect x="16" y="15" width="12" height="9" rx="2" fill="#fff"/><rect x="32" y="15" width="12" height="9" rx="2" fill="#fff"/><rect x="48" y="15" width="12" height="9" rx="2" fill="#fff"/><rect x="64" y="15" width="16" height="9" rx="2" fill="#fff"/><path d="M42 10 50 2H62" stroke="#24313D" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
  var PHRASES = ['Permis de conduire catégorie Coin.', 'Prochain arrêt : la mare.', 'Je suis à l\'heure, moi. Et toi ?', 'Coin-coin, mais sans prise de bec.'];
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
        (a.sched ? '<em class="tag">Horaire prévu, le canard dort encore</em>' : a.away === 0 ? 'Prochain arrêt du véhicule' : 'À ' + a.away + ' arrêt' + (a.away > 1 ? 's' : '') + ' d\'ici') + '</span>' +
        (walkS ? '<span class="leave' + (leave <= 60 ? ' now' : '') + '">' + (leave <= 0 ? 'File, petit canard ! Pars maintenant.' : 'Marche ' + f.walk + ' min · pars dans ' + (leave < 60 ? leave + ' s' : Math.floor(leave / 60) + ' min')) + '</span>' : '');
      nextHtml = arr.slice(pick + 1, pick + 4).map(function (x) { return '<span class="pill' + (x.sched ? ' sched' : '') + '">' + mins(x.t - now) + '</span>'; }).join('');
      if (pick > 0) missed = 'Trop tôt pour toi : passe dans ' + mins(arr[0].t - now);
      if (a.sched) { state = 'sleep'; }
      else if (walkS && leave <= 0 && s > 0) { state = 'rush'; bubble = 'Cours !'; pct = 0.94; }
      else if (s < 60) { state = 'hop'; bubble = 'Coin-coin !'; pct = 0.94; }
      else { state = 'run'; pct = 0.06 + 0.88 * (1 - Math.min(s, 900) / 900); }
    }
    if (i.n.err) { state = 'lost'; bubble = ''; }
    el.className = 'card' + (urgent ? ' urgent' : '') + (empty ? ' empty' : '') + flags(el);
    put(el, 'eta', '.eta', etaHtml); cls(el, 'etac', '.eta', 'eta' + (word ? ' word' : ''));
    put(el, 'sub', '.sub', sub); put(el, 'next', '.next', nextHtml ? 'Puis ' + nextHtml : '');
    el.querySelector('.next').style.display = nextHtml ? '' : 'none'; put(el, 'missed', '.missed', esc(missed));
    var dw = el.querySelector('.duckwrap'), bb = el.querySelector('.bubble');
    if (el._c.pose !== state) { el._c.pose = state; dw.querySelector('.f-main').setAttribute('href', '#' + POSE[state]); }
    cls(el, 'dw', '.duckwrap', 'duckwrap ' + state); dw.style.left = (pct * 100).toFixed(1) + '%';
    if (el._c.bub !== bubble) { el._c.bub = bubble; bb.textContent = bubble; bb.classList.toggle('on', !!bubble); }
    bb.classList.toggle('r', pct > 0.72);
    var egg = el.querySelector('.egg'); if (egg) egg.style.left = dw.style.left;
  }

  var HELLO = function (g) { return '<div class="hello"><svg class="big" viewBox="' + CAM + '" data-act="quack" role="img" aria-label="Un canard"><use class="f-main" href="#d-seul"/><use class="cap" href="#cap"/></svg><h2>' + (g === 'home' ? 'Départ de la maison' : 'Départ du travail') + '</h2><p>Mare vide ! Ajoute ton premier trajet : la ligne, la direction et l\'arrêt. Le canard guette ton bus. <b>Tes horaires sans prise de bec.</b></p><button class="primary" data-act="add">Ajouter un trajet</button></div>'; };

  function render() {
    var now = Date.now() / 1000, g = S.group;
    ['home', 'work'].forEach(function (k) {
      var t = $('#tab-' + k), n = S.favs.filter(function (f) { return f.group === k; }).length;
      t.setAttribute('aria-selected', String(k === g)); t.querySelector('.count').textContent = n ? '· ' + n : '';
    });
    var ready = used().every(function (k) { return !!N(k).data; });
    document.body.classList.toggle('ready', ready);
    if (!ready) { return; }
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
    list.forEach(function (f) { updateCard(els[f.id], f, now); });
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
    var s = sh(), body = $('#sheet-body'), title = $('#sheet-title'), back = $('#sheet-back'), D = N(s.net).data;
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

  // ---------- coin-coin (synthétisé, uniquement quand tu touches le canard) ----------
  function quackPose() {
    document.querySelectorAll('.icon-btn .f-main, .hello .big .f-main').forEach(function (u) {
      u.setAttribute('href', '#d-coincoin'); clearTimeout(u._t); u._t = setTimeout(function () { u.setAttribute('href', '#d-seul'); }, 1000);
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
  document.addEventListener('input', function (ev) { if (ev.target.id === 'q') fillStops(ev.target.value); if (ev.target.id === 'rq') { sh().rq = ev.target.value; fillRoutes(); } });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && sh().open) closeSheet(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { refresh(); render(); } });
  window.addEventListener('online', refresh);

  // ---------- démarrage ----------
  render();
  Promise.all(used().map(ensure)).then(function () {
    var cur = S.favs.filter(function (f) { return f.group === S.group; }).length;
    if (!cur && S.favs.length) S.group = S.favs[0].group;
    render(); return refresh(true);
  }).catch(function (e) {
    $('#banner').hidden = false; $('#banner').textContent = 'Impossible de charger les horaires (' + e.message + ').';
  });
  setInterval(render, 1000);
  setInterval(function () { if (document.visibilityState === 'visible') refresh(); }, REFRESH_MS);
  if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (e) {} }
  window.__FB = S; // pratique pour le débogage
})();
