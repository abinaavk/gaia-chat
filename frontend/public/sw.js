// Cache the shell only. Private chats, images, and API responses never enter
// CacheStorage, including after sign-out or while the device is offline.
// Renamed from 'gaia-shell-v1' for Gaia Chat; activate below deletes every
// other cache, so installed apps drop the old-prefix shell cache too.
const CACHE = 'gaia-chat-shell-v2';
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || u.pathname.startsWith('/api/') || e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && (e.request.mode === 'navigate' || u.pathname.startsWith('/assets/'))) {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return r;
  }).catch(async () => {
    const r = await caches.match(e.request);
    if (r) return r;
    if (e.request.mode === 'navigate') return caches.match('/');
    return Response.error();
  }));
});
