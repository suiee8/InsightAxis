"use client";

import { useEffect, useState } from "react";
import type { Batch, Benchmark, Freshness, PageOfTrades, Phase12Index, ScopeSummary } from "@/lib/phase12";

export type Phase12Data = { source?: "published"; index: Phase12Index | null; batch: Batch | null; freshness: Freshness | null;
  benchmarks?: Benchmark[]; defaultScope?: ScopeSummary | null; defaultPage?: PageOfTrades | null };

export async function phase12Json<T>(query = "", signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/phase12${query}`, { cache: "no-store", signal })
    .catch(() => { throw new Error("The statistics service is unreachable. Retry this read safely."); });
  const body = await response.json();
  if (!response.ok) throw new Error(body.detail ?? `HTTP ${response.status}`);
  return body as T;
}

export function usePhase12(query: string) {
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Phase12Data | null>(null);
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
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, attempt]);
  return { data, error, retry: () => { setError(null); setAttempt(v=>v+1); } };
}
