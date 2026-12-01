/* gustave.js : Gustave, la mascotte de Coin de Poche. Un seul endroit pour les poses, les animations et le choix de la pose.
   Les illustrations sont des PNG détourés (dossier gustave/) : on ne redessine rien, on ne les agrandit pas trop. */
(function (root) {
  'use strict';
  var DIR = 'gustave/';
  // pose logique -> images (WebP) + animation. Durées tirées de animations/manifest.json du kit.
  var POSES = {
    debout:        { f: ['debout'], fx: 'breathe' },
    dodo:          { f: ['dodo-pied'], fx: 'soft', ms: 2600 },
    attente:       { f: ['attente'] },
    dock:          { f: ['bus-arrive'] },
    ok:            { f: ['ok-mare'], fx: 'breathe' },
    marche:        { f: ['marche-a', 'marche-b'], ms: 800 },
    course:        { f: ['cours'], fx: 'bounce', ms: 450 },
    saute:         { f: ['saute'], fx: 'hop' },
    joie:          { f: ['debout', 'saute', 'sourire'], ms: 1300 },
    coincoin:      { f: ['debout', 'coincoin'], ms: 500 },
    froid:         { f: ['froid'], fx: 'shiver', ms: 350 },
    vent:          { f: ['vent'], fx: 'sway', ms: 1200 },
    matin:         { f: ['matin'], fx: 'soft', ms: 1500 },
    nuit:          { f: ['nuit'] },
    pluie:         { f: ['parapluie'] },
    chaud:         { f: ['chaud'] },
    verglas:       { f: ['verglas'] },
    bureau:        { f: ['bureau'] },
    sourire:       { f: ['sourire'] },
    perturbations: { f: ['perturbations'] },
    perdu:         { f: ['perdu'], fx: 'shiver', ms: 900 }
  };

  function html(pose, opts) {
    var p = POSES[pose] || POSES.debout, n = p.f.length, ms = p.ms || 800;
    var cls = 'gus' + (n > 1 ? ' n' + n : '') + (p.fx ? ' fx-' + p.fx : '');
    var st = '--ms:' + ms + 'ms;' + (opts && opts.w ? '--w:' + opts.w + 'px;' : '');
    var imgs = p.f.map(function (name, i) {
      var delay = n > 1 ? ' style="animation-delay:-' + Math.round(ms * (1 - i / n)) + 'ms"' : '';
      return '<img src="' + DIR + name + '.webp" alt="" draggable="false"' + delay + '>';
    }).join('');
    return '<span class="' + cls + '" data-pose="' + pose + '" style="' + st + '" aria-hidden="true">' + imgs + '</span>';
  }
  // met à jour un conteneur persistant sans le reconstruire si la pose n'a pas changé (les animations ne redémarrent pas)
  function set(el, pose, opts) {
    if (!el || el.dataset.gp === pose) return;
    if (!opts && el.dataset.w) opts = { w: Number(el.dataset.w) };
    el.dataset.gp = pose; el.innerHTML = html(pose, opts);
  }
  function preload() {
    var seen = {}; Object.keys(POSES).forEach(function (k) { POSES[k].f.forEach(function (n) { if (!seen[n]) { seen[n] = 1; var i = new Image(); i.src = DIR + n + '.webp'; } }); });
  }

  // Choix de la pose. Priorité (CLAUDE.md du kit) :
  // pas de réseau > perturbations > départ imminent > verglas > pluie > froid/chaleur/vent > nuit > matin > bureau > sourire.
  // Chaque entrée de ctx est soit absente, soit un texte qui explique POURQUOI (on n'affiche jamais une phrase de canard seule).
  function pick(ctx) {
    ctx = ctx || {};
    var order = [
      ['net', 'perdu', 'Bec dans l’eau !'],
      ['alert', 'perturbations', 'Ça coince dans le coin.'],
      ['leave', 'course', 'Aux palmes !'],
      ['ice', 'verglas', 'Petits pas de canard !'],
      ['rain', 'pluie', 'Un vrai temps de canard !'],
      ['cold', 'froid', 'Ça caille sous les plumes.'],
      ['hot', 'chaud', 'Ça chauffe sous les plumes.'],
      ['wind', 'vent', 'Ça décoiffe !'],
      ['soon', 'attente', 'Ton bus se rapproche.'],
      ['night', 'nuit', 'Nuit noire, lampe frontale de rigueur.'],
      ['morning', 'matin', 'Debout là-dedans !'],
      ['office', 'bureau', 'Cap sur le bureau.']
    ];
    for (var i = 0; i < order.length; i++) {
      var why = ctx[order[i][0]];
      if (why) return { key: order[i][0], pose: order[i][1], line: order[i][2], why: why };
    }
    return { key: 'ok', pose: 'ok', line: 'Tout baigne dans la mare !', why: ctx.okWhy || 'Rien de spécial à signaler.' };
  }

  var api = { POSES: POSES, html: html, set: set, pick: pick, preload: preload };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GUS = api;
})(typeof window !== 'undefined' ? window : globalThis);
