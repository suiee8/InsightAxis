"use client";
import { useSyncExternalStore } from "react";
import { chartTimeZone, setChartTimeZone, TIME_CHANGE } from "@/lib/display-time";
function subscribe(fn: () => void) {
  window.addEventListener(TIME_CHANGE,fn);
  window.addEventListener("storage",fn);
  return () => { window.removeEventListener(TIME_CHANGE,fn); window.removeEventListener("storage",fn); };
}
const server = () => "UTC";
export function TimeZoneSelect() {
  const zone = useSyncExternalStore(subscribe, chartTimeZone, server);
  return <label className="chart-zone">Chart time <select value={zone ?? "local"} onChange={e=>setChartTimeZone(e.currentTarget.value === "UTC" ? "UTC" : "local")}>
    <option value="UTC">UTC</option><option value="local">Local</option>
  </select></label>;
}
