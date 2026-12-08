// Minimal service worker so Chrome / Edge recognizes /terminal.html as an installable desktop PWA.
// All API and WebSocket requests pass straight through to the network without stale caching.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});
