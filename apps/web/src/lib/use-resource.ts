"use client";
import { useEffect, useState } from "react";

export function useResource<T>(url: string | null, every = 0) {
  const [result, set] = useState<{ url:string; data?:T; error?:true }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    async function read() {
      try {
        const r = await fetch(url!, { cache:"no-store", signal:AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]) });
        if (!r.ok) throw new Error("unavailable");
        const data = await r.json() as T;
        if (!controller.signal.aborted) set({url:url!,data});
      } catch {
        if (!controller.signal.aborted) set({url:url!,error:true});
      }
    }
    void read();
    const timer = every ? setInterval(read,every) : undefined;
    return () => { controller.abort(); clearInterval(timer); };
  },[url,every,attempt]);
  return { ...(result?.url === url ? result : {}), retry: () => { set(undefined); retry(v=>v+1); } };
}
