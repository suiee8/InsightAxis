// InsightAxis push handler. It only shows what the server sends and opens the app when a notification is clicked.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "InsightAxis alert", body: event.data ? event.data.text() : "" };
  }
  if (!data || typeof data !== "object") return;
  const title = String(data.title || "InsightAxis alert").slice(0, 120);
  event.waitUntil(
    self.registration.showNotification(title, {
      body: String(data.body || "").slice(0, 300),
      tag: data.data && /^[a-z0-9-]{1,64}$/i.test(String(data.data.event_id ?? "")) ? "ia-" + data.data.event_id : "ia-alert",
      icon: "/icon.png",
      data: { url: "/alerts" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      const openAlerts = list.find(client => new URL(client.url).pathname === "/alerts");
      if (openAlerts) return openAlerts.focus();
      return self.clients.openWindow("/alerts");
    }),
  );
});
