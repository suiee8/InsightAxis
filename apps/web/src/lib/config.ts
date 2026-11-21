/** Public runtime configuration. Nothing secret belongs here: these values ship to the browser. */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/+$/, "");

/** Binance public market-data WebSocket base (browser-direct live feed). */
export const BINANCE_WS_URL = (process.env.NEXT_PUBLIC_BINANCE_WS_URL ?? "wss://stream.binance.com:9443").replace(
  /\/+$/,
  "",
);
