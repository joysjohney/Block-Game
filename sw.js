/**
 * Block Puzzle Blast - Production Service Worker for Offline Gameplay Resilience
 */

const CACHE_NAME = 'bpb-v1.2.0';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './apple-touch-icon.png',
  './android-chrome-192x192.png',
  './android-chrome-512x512.png',
  './css/style.css',
  './css/game.css',
  './css/animations.css',
  './css/responsive.css',
  './js/main.js',
  './js/game.js',
  './js/board.js',
  './js/pieces.js',
  './js/controls.js',
  './js/scoring.js',
  './js/combos.js',
  './js/animations.js',
  './js/audio.js',
  './js/storage.js',
  './js/ui.js',
  './js/supabase-config.js',
  './js/auth-service.js',
  './js/profile-service.js',
  './js/leaderboard-api.js',
  './assets/icons/favicon.svg',
  './assets/icons/logo.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(CORE_ASSETS).catch((err) => {
        console.warn('[SW] Pre-caching non-fatal warning:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Allow live network for Supabase API calls and Edge Functions
  if (url.hostname.includes('supabase.co') || url.pathname.includes('/functions/v1/')) {
    return;
  }

  // Cache-first strategy for local game shell assets
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      return fetch(event.request).then((networkResponse) => {
        // Cache successful responses for game assets
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      }).catch(() => {
        // Fallback for document navigation
        if (event.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
      });
    })
  );
});
