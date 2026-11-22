"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export interface AlertEvent {
  id: number;
  at: number;
  kind: string;
  symbol: string;
  venue: string;
  timeframe: string;
  title: string;
  body: string;
  price: number | null;
  delivered: { push?: Record<string, number>; telegram?: string };
}

const SEEN = "ia.alerts.seen";
const PUSH_ON = "ia.push.on";

/** Header link with the number of alerts fired since you last opened the Alerts page, and a spoken notice for new ones. */
export function AlertBell() {
  const [unread, setUnread] = useState(0);
  const [latest, setLatest] = useState<AlertEvent | null>(null);
  const announced = useRef(0);

  useEffect(() => {
    let stop = false;
    const tick = async (): Promise<void> => {
      try {
        const res = await fetch("/api/v1/alerts/events?limit=20");
        if (!res.ok || stop) return;
        const { events } = (await res.json()) as { events: AlertEvent[] };
        const top = events[0]?.id ?? 0;
        if (localStorage.getItem(SEEN) === null) {
          // First visit in this browser: alerts from before now are history, not news.
          localStorage.setItem(SEEN, String(top));
          announced.current = top;
        }
        const since = Number(localStorage.getItem(SEEN));
        const fresh = events.filter((e) => e.id > since);
        setUnread(fresh.length);
        const newest = fresh[0];
        if (newest && newest.id > announced.current) {
          announced.current = newest.id;
          setLatest(newest);
          const canNotify = typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden && localStorage.getItem(PUSH_ON) !== "1";
          if (canNotify) new Notification(newest.title, { body: newest.body, tag: `ia-${newest.id}` });
          setTimeout(() => setLatest((l) => (l?.id === newest.id ? null : l)), 10_000);
        }
      } catch {
        /* offline or the API is restarting */
      }
    };
    void tick();
    const id = setInterval(() => void tick(), 10_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);
  return (
    <>
      <Link className="motion-switch alert-link" href="/alerts" aria-label={unread ? `Alerts, ${unread} new` : "Alerts"}>
        <span>Alerts</span>
        {unread ? <span className="alert-count">{unread}</span> : null}
      </Link>
      <div className="alert-toast" role="status" aria-live="polite">
        {latest ? (
          <Link href="/alerts">
            <strong>{latest.title}</strong>
            <span>{latest.body}</span>
          </Link>
        ) : null}
      </div>
    </>
  );
}
