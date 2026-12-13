/*
 * Push-only service worker (ADR 0017). There is deliberately no `fetch`
 * handler: HTML and /api responses must never be cached or replayed offline.
 */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

const FALLBACK = {
  title: "OwnCycle",
  body: "You have a cycle check-in waiting. Open OwnCycle to view.",
  url: "/dashboard",
};

function safeRelativePath(value, fallback) {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
    ? value
    : fallback;
}

function parseNotification(raw) {
  if (typeof raw !== "string" || raw.length === 0) {
    return FALLBACK;
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return FALLBACK;
  }

  if (typeof data !== "object" || data === null) {
    return FALLBACK;
  }

  return {
    title:
      typeof data.title === "string" &&
      data.title.trim().length > 0 &&
      data.title.length <= 80
        ? data.title
        : FALLBACK.title,
    body:
      typeof data.body === "string" &&
      data.body.trim().length > 0 &&
      data.body.length <= 300
        ? data.body
        : FALLBACK.body,
    url: safeRelativePath(data.url, FALLBACK.url),
  };
}

self.addEventListener("push", (event) => {
  let raw = null;
  try {
    raw = event.data ? event.data.text() : null;
  } catch {
    raw = null;
  }

  const payload = parseNotification(raw);
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: "owncycle-reminder",
      data: { url: payload.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = safeRelativePath(
    event.notification.data && event.notification.data.url,
    FALLBACK.url,
  );

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of windows) {
        if ("focus" in client) {
          try {
            const clientUrl = new URL(client.url);
            if (clientUrl.origin === self.location.origin) {
              await client.focus();
              return;
            }
          } catch {
            // A client without a readable URL cannot be focused; try the next.
          }
        }
      }

      await self.clients.openWindow(targetUrl);
    })(),
  );
});
