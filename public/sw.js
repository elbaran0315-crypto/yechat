// No caching here on purpose — every screen shows live financial data, so this app
// should always hit the network. The fetch handler only exists because some Android
// browsers require one before they'll offer "Add to Home Screen".
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {});
