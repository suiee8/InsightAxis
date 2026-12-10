/** Public runtime configuration. Nothing secret belongs here: these values ship to the browser. */
const strip = (u: string): string => u.replace(/\/+$/, "");

export const PUBLIC_MODE = process.env.NEXT_PUBLIC_APP_MODE || "local";
export const API_URL = PUBLIC_MODE === "local" ? strip(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000") : "";

/** WebSocket bases: public exchange market-data endpoints plus the backend relay. */
export const WS_URLS: Record<string, string> = {
  binance: strip(process.env.NEXT_PUBLIC_BINANCE_WS_URL ?? "wss://stream.binance.com:9443"),
  "binance-perp": strip(process.env.NEXT_PUBLIC_BINANCE_PERP_WS_URL || "wss://fstream.binance.com/market"),
  bybit: strip(process.env.NEXT_PUBLIC_BYBIT_WS_URL ?? "wss://stream.bybit.com"),
  relay: PUBLIC_MODE === "local" ? strip(process.env.NEXT_PUBLIC_RELAY_WS_URL ?? API_URL.replace(/^http/, "ws")) : "",
};
