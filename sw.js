// Service worker de MetroStudent:
//  · recibe las notificaciones push (alertas reales del Metro y de estudiantes cercanos)
//  · abre la app en la alerta al tocar la notificación
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {}); // necesario para que Android ofrezca "Instalar app"

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "MetroStudent", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "MetroStudent", {
    body: d.body || "",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: d.tag || "metrostudent",
    renotify: true,
    requireInteraction: !!d.fuerte,
    vibrate: d.fuerte ? [400, 150, 400, 150, 400] : [200, 100, 200],
    data: { url: d.url || "./" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const t of tabs) {
      if (t.url.startsWith(self.registration.scope)) { await t.focus(); return t.navigate(url); }
    }
    return self.clients.openWindow(url);
  })());
});
