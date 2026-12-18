// CRUMBELTON reminder notifications. Registered by the player only after you allow notifications.
// It shows the notifications the page asks for and, when one is clicked, brings the player forward.
// It has no fetch handler: it never sees, caches or changes the page's requests.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(wins => {
    const w = wins.find(c => /\/(player)?$/.test(new URL(c.url).pathname)) || wins[0];
    return w ? w.focus() : self.clients.openWindow('/player');
  }));
});
