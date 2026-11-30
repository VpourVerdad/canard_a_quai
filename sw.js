/* Service worker : l'application s'ouvre même sans réseau (le temps réel, lui, exige du réseau). */
const CACHE = 'canard-v5';
const SHELL = ['./', 'index.html', 'core.js', 'app.js', 'data.json', 'data-remi.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon.svg', 'assets/mare.svg', 'assets/coin.mp3', 'assets/panneau-arret.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // flux Fil Bleu : jamais en cache
  // réseau d'abord (toujours la dernière version), cache en secours
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
