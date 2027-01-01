import { activeMarket } from "./markets";

export const paperKey = "ia.planner.paper.v1";
export type Entry = { id: string; symbol: string; timeframe: string; entry: number; stop: number; note: string };

export function currentJournal(): Entry[] {
  const saved: unknown = JSON.parse(localStorage.getItem(paperKey) ?? "[]");
  if (!Array.isArray(saved)) throw Error("Unreadable journal");
  return saved.filter((e): e is Entry => !!e && typeof e.id === "string" && typeof e.symbol === "string"
    && !!activeMarket("binance", e.symbol) && typeof e.timeframe === "string" && Number.isFinite(e.entry)
    && Number.isFinite(e.stop) && typeof e.note === "string");
}
