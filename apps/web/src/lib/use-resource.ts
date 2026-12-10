"use client";

import { useEffect, useState } from "react";

export function useResource<T>(url: string | null, every = 0) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: true }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;

    async function read(endpoint: string) {
      if (pending || document.hidden || controller.signal.aborted) return;
      pending = true;
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18_000)]),
        });
        if (!response.ok) throw new Error("Resource unavailable");
        const data = await response.json() as T;
        if (!controller.signal.aborted) setResult({ url: endpoint, data });
      } catch {
        if (!controller.signal.aborted) {
          setResult(previous => ({ url: endpoint, data: previous?.url === endpoint ? previous.data : undefined, error: true }));
        }
      } finally {
        pending = false;
        if (every && !controller.signal.aborted && !document.hidden) {
          timer = setTimeout(() => void read(endpoint), every);
        }
      }
    }

    const resume = () => {
      clearTimeout(timer);
      if (every || !pending) void read(url);
    };
    void read(url);
    if (every || document.hidden) document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [url, every, attempt]);

  return {
    ...(result?.url === url ? result : {}),
    retry: () => setAttempt(value => value + 1),
  };
}
