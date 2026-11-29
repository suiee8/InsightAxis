"use client";

import { useEffect, useState } from "react";
import type { Batch, Freshness, Phase12Index } from "@/lib/phase12";

export type Phase12Data = { index: Phase12Index | null; batch: Batch | null; freshness: Freshness | null };

export async function phase12Json<T>(query = "", signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/phase12${query}`, { cache: "no-store", signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.detail ?? `HTTP ${response.status}`);
  return body as T;
}

export function usePhase12(initial: Phase12Data | null = null, query = "") {
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;
    async function refresh() {
      let interval = 15_000;
      try {
        if (document.hidden) return;
        const next = await phase12Json<Phase12Data>(query, controller.signal);
        if (!controller.signal.aborted) {
          setData(next);
          setError(null);
        }
        if (next.batch?.state === "running") interval = 2500;
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Statistics unavailable.");
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(() => void refresh(), interval);
      }
    }
    if (initial) timer = window.setTimeout(() => void refresh(), 15_000);
    else void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [initial, query]);
  return { data, error };
}
