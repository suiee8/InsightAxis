// InsightAxis push handler. It only shows what the server sends and opens the app when a notification is clicked.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "InsightAxis alert", body: event.data ? event.data.text() : "" };
  }
  const title = String(data.title || "InsightAxis alert").slice(0, 120);
  event.waitUntil(
    self.registration.showNotification(title, {
      body: String(data.body || "").slice(0, 300),
      tag: data.data && data.data.event_id ? "ia-" + data.data.event_id : "ia-alert",
      icon: "/icon.svg",
      data: { url: "/alerts" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) if ("focus" in c) return c.focus();
      return self.clients.openWindow("/alerts");
    }),
  );
});
