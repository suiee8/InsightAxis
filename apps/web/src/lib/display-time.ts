const KEY = "ia.chart-time";
export const TIME_CHANGE = "ia:time-zone";
export function chartTimeZone(): "UTC" | undefined {
  if (typeof window === "undefined") return "UTC";
  try { return localStorage.getItem(KEY) === "local" ? undefined : "UTC"; }
  catch { return "UTC"; }
}
export function setChartTimeZone(value: "UTC" | "local") {
  try { localStorage.setItem(KEY, value); } catch { return; }
  window.dispatchEvent(new Event(TIME_CHANGE));
}
