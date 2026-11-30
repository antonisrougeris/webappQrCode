/* SKANARE LIVE v3: same branded assets for scans and tests. Never cache authenticated pages. */
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const raw = event.notification.data?.url;
  const path = raw === "/el/my-qr" ? raw : "/my-qr";
  const url = new URL(path, self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(c => c.url === url);
    if (existing) return existing.focus();
    return clients.openWindow(url);
  })());
});
importScripts("https://www.gstatic.com/firebasejs/12.6.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.6.0/firebase-messaging-compat.js");
const p = new URL(self.location.href).searchParams;
firebase.initializeApp(Object.fromEntries(["apiKey","authDomain","projectId","messagingSenderId","appId"].map(k => [k,p.get(k)])));
firebase.messaging().onBackgroundMessage(payload => {
  const d = payload.data || {};
  if (d.kind !== "skanare-live") return;
  return self.registration.showNotification(d.title || "SKANARE LIVE", {
    body: d.body, icon: "/live-brand-icon-192.png?v=3", badge: "/live-brand-badge.png?v=3",
    image: "/live-brand-banner.png?v=3", tag: d.tag, data: { url: d.url },
  });
});
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
