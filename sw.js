/* Service worker : l'application s'ouvre même sans réseau (le temps réel, lui, exige du réseau). */
const CACHE = 'cdp-v4';
const SHELL = ['./', 'index.html', 'core.js', 'gustave.js', 'weather.js', 'app.js', 'data.json', 'data-remi.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'assets/mare.svg', 'assets/coin.mp3',
  'fonts/balsamiq-sans-latin-700-normal.woff2', 'fonts/nunito-sans-latin-400-normal.woff2', 'fonts/nunito-sans-latin-700-normal.woff2', 'fonts/nunito-sans-latin-ext-400-normal.woff2', 'fonts/nunito-sans-latin-ext-700-normal.woff2', 'gustave/logo.webp',
  'ui/nav-accueil-normal.svg', 'ui/nav-accueil-actif.svg', 'ui/nav-bus-normal.svg', 'ui/nav-bus-actif.svg', 'ui/nav-meteo-normal.svg', 'ui/nav-meteo-actif.svg', 'ui/motif-mare.svg', 'ui/panneau-arret.webp', 'ui/scene-mare-matin.webp', 'ui/vide-aucun-trajet.webp', 'ui/vide-pas-de-reseau.webp', 'ui/vide-service-termine.webp'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // flux temps réel et météo : jamais en cache
  // réseau d'abord (toujours la dernière version), cache en secours
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
