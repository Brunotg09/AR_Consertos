/* eslint-disable no-restricted-globals */
/**
 * Service Worker DEDICADO para Push Notifications (AR Consertos)
 *
 * Por que existe separado do /sw.js (next-pwa/workbox)?
 * - O workbox faz precache de assets → em dev os manifestos dão 404 → SW nunca ativa
 * - Push precisa de um SW que ATIVE rápido e com certeza
 * - Este arquivo não faz precache, então instala e ativa instantaneamente
 *
 * Registrado com scope "/push-notifications" para coexistir com o workbox em "/".
 */

self.addEventListener("install", (event) => {
  // Ativa imediatamente
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/* ──────────────────────────────────────────────────────────
 * RENDERIZAÇÃO DA NOTIFICAÇÃO
 * ────────────────────────────────────────────────────────── */

function renderNotification(data) {
  const category = data.category || "system";
  const categoryLabel = data.data?.categoryLabel || "";
  const categoryEmoji = data.data?.categoryEmoji || "";
  const categoryColor = data.data?.categoryColor || "#64748B";

  const title = data.title || "AR Consertos";
  const body = data.body || data.message || "";

  // Título já vem com emoji do template — evita duplicar
  const fullTitle = title.startsWith(categoryEmoji) ? title : `${categoryEmoji} ${title}`.trim();

  // Botões de ação (até 2 — limite do Chrome em mobile)
  const actions = (data.actions || []).slice(0, 2).map((a) => ({
    action: a.action,
    title: a.title,
    icon: "/icons/icon-96x96.png",
  }));

  const options = {
    body,
    icon: data.icon || "/logo_ArConsertos.webp",
    badge: data.badge || "/icons/icon-96x96.png",
    image: data.image,
    tag: data.tag || `ar-consertos-${category}`,
    renotify: true,
    requireInteraction: data.priority === "high",
    timestamp: Date.now(),
    silent: false,
    data: {
      ...(data.data || {}),
      url: data.url || "/",
      category,
      categoryLabel,
      categoryColor,
    },
    vibrate: data.priority === "high" ? [200, 100, 200, 100, 200] : [150, 75, 150],
    actions,
  };

  return { title: fullTitle, options };
}

self.addEventListener("push", (event) => {
  let data = {};

  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "AR Consertos", body: event.data ? event.data.text() : "" };
  }

  const { title, options } = renderNotification(data);

  event.waitUntil(self.registration.showNotification(title, options));
});

/* ──────────────────────────────────────────────────────────
 * CLIQUE NA NOTIFICAÇÃO
 * ────────────────────────────────────────────────────────── */

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const action = event.action || "view";
  const notificationData = event.notification.data || {};
  const targetUrl = notificationData.url || "/";

  // Ação "dismiss" — só fecha
  if (action === "dismiss") {
    event.waitUntil(Promise.resolve());
    return;
  }

  // Foca/abre a janela
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url === targetUrl && "focus" in client) {
          return client.focus();
        }
      }
      // Preferência: mesma origem, qualquer rota
      for (const client of clientList) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});

/* ──────────────────────────────────────────────────────────
 * FECHAR NOTIFICAÇÃO
 * ────────────────────────────────────────────────────────── */

self.addEventListener("notificationclose", (event) => {
  // Hook para analytics futuro
});
