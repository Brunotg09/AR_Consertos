// Custom Service Worker for Push Notifications (AR Consertos)
// Automatically merged by next-pwa into public/sw.js
// NOTA: o registration principal usa /push-sw.js (dedicado). Este arquivo
// mantém compatibilidade para subscriptions antigas apontando para /sw.js.

self.addEventListener("push", function (event: any) {
  let data: any = {};

  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "AR Consertos", body: event.data ? event.data.text() : "" };
  }

  const category = data.category || "system";
  const categoryEmoji = data.data?.categoryEmoji || "";
  const title = data.title || "AR Consertos";
  const fullTitle = title.startsWith(categoryEmoji) ? title : `${categoryEmoji} ${title}`.trim();

  const options: any = {
    body: data.body || data.message || "Você tem uma nova atualização.",
    icon: data.icon || "/logo_ArConsertos.webp",
    badge: data.badge || "/icons/icon-96x96.png",
    image: data.image,
    tag: data.tag || `ar-consertos-${category}`,
    renotify: true,
    requireInteraction: data.priority === "high",
    timestamp: Date.now(),
    data: {
      ...(data.data || {}),
      url: data.url || "/",
      category,
    },
    vibrate: data.priority === "high" ? [200, 100, 200, 100, 200] : [150, 75, 150],
    actions: (data.actions || []).slice(0, 2).map((a: any) => ({
      action: a.action,
      title: a.title,
      icon: "/icons/icon-96x96.png",
    })),
  };

  event.waitUntil((self as any).registration.showNotification(fullTitle, options));
});

self.addEventListener("notificationclick", function (event: any) {
  event.notification.close();

  const action = event.action || "view";
  const notificationData = event.notification.data || {};
  const targetUrl = notificationData.url || "/";

  if (action === "dismiss") {
    event.waitUntil(Promise.resolve());
    return;
  }

  event.waitUntil(
    (self as any).clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clientList: any[]) {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if (client.url === targetUrl && "focus" in client) {
          return client.focus();
        }
      }
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if ("focus" in client) {
          return client.focus();
        }
      }
      if ((self as any).clients.openWindow) {
        return (self as any).clients.openWindow(targetUrl);
      }
    })
  );
});
