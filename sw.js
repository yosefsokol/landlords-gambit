/*
 * Service worker for Landlord's Gambit (Chromebook build).
 *
 * Strategy: precache everything on install, then serve cache-first. The game
 * is a fixed set of ~10 small files with no network calls of its own, so once
 * it is installed it never needs the network again.
 *
 * IMPORTANT: bump CACHE_VERSION whenever any precached file changes —
 * including after running `node chromebook/sync.js`. Without a bump, players
 * keep the old cached copy forever.
 */
'use strict';

const CACHE_VERSION = 'v2';
const CACHE_NAME = `landlords-gambit-${CACHE_VERSION}`;

const PRECACHE = [
  './',
  './index.html',
  './pong.html',
  './manifest.json',
  './css/style.css',
  './css/chromebook.css',
  './css/pong.css',
  './js/data.js',
  './js/engine.js',
  './js/ai.js',
  './js/sound.js',
  './js/ui.js',
  './js/pong.js',
  './fonts/inter-var.woff2',
  './fonts/playfair-var.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE))
    // No skipWaiting: a new version takes over the next time the app is
    // launched, so an update can never swap files out from under a game
    // that is mid-turn.
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(
        names
          .filter(n => n.startsWith('landlords-gambit-') && n !== CACHE_NAME)
          .map(n => caches.delete(n))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Any navigation (including a deep link or a refresh) resolves to one of the
  // two shells: the board game, or the Hanukkah pong side game.
  if (req.mode === 'navigate') {
    const shell = url.pathname.endsWith('/pong.html') ? './pong.html' : './index.html';
    event.respondWith(
      caches.match(shell).then(hit => hit || fetch(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        // Opportunistically cache anything same-origin we did not precache.
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
