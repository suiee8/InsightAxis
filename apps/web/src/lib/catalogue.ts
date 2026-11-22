/**
 * Asset classes for the Atlas. Each is represented by one of the template's six crystal
 * specimens (index into /public/crystals and the mesh set).
 */
export interface AssetClass {
  slug: string;
  code: string;
  name: string;
  crystal: number;
  crystalName: string;
  kind: string;
  status: "live" | "delayed" | "planned";
  statusNote: string;
  providers: string;
  latency: string;
  description: string;
}

export const ASSET_CLASSES: AssetClass[] = [
  {
    slug: "crypto",
    code: "IA–01",
    name: "Crypto",
    crystal: 0,
    crystalName: "Obsidian Spire",
    kind: "Spot markets",
    status: "live",
    statusNote: "Real-time",
    providers: "Binance and Bybit WebSockets (browser-direct); Coinbase via the relay; ccxt history",
    latency: "Real-time",
    description:
      "Seven prisms grow from a shared base, like spot pairs around one quote asset. Binance and Bybit stream straight into your browser; Coinbase arrives through the InsightAxis relay.",
  },
  {
    slug: "equities",
    code: "IA–02",
    name: "Equities",
    crystal: 1,
    crystalName: "Eclipse Core",
    kind: "Stocks and ETFs",
    status: "delayed",
    statusNote: "Delayed",
    providers: "Yahoo Finance via yfinance (free, delayed, personal use). Paid upgrade path: Polygon, Alpaca, Finnhub, Twelve Data",
    latency: "Delayed; polled every 15 s; regular session only",
    description: "Broad planes around a single dark core. Free equity data is delayed and labelled as such on every chart.",
  },
  {
    slug: "forex",
    code: "IA–03",
    name: "Forex",
    crystal: 3,
    crystalName: "Twin Vector",
    kind: "Currency pairs",
    status: "delayed",
    statusNote: "Delayed",
    providers: "Yahoo Finance (EURUSD=X style tickers). Paid upgrade path: Twelve Data, Finnhub, Polygon",
    latency: "Delayed; polled every 15 s",
    description: "Two tapered prisms at slightly different angles, one per side of a pair.",
  },
  {
    slug: "commodities",
    code: "IA–04",
    name: "Commodities",
    crystal: 2,
    crystalName: "Lunar Bloom",
    kind: "Continuous futures",
    status: "delayed",
    statusNote: "Delayed",
    providers: "Yahoo Finance continuous futures (GC=F, CL=F…). Paid upgrade path via adapters",
    latency: "Delayed; polled every 15 s",
    description: "Eleven points open around a common center: metals, energy and agriculture around one macro cycle.",
  },
  {
    slug: "indices",
    code: "IA–05",
    name: "Indices",
    crystal: 4,
    crystalName: "Void Ring",
    kind: "Benchmarks",
    status: "delayed",
    statusNote: "Delayed",
    providers: "Yahoo Finance (^GSPC, ^NDX, ^NSEI…). Paid upgrade path via adapters",
    latency: "Delayed; polled every 15 s",
    description: "Ten cut segments around an open center, each one a constituent of the whole.",
  },
  {
    slug: "derivatives",
    code: "IA–06",
    name: "Derivatives",
    crystal: 5,
    crystalName: "Drift Array",
    kind: "Perpetuals: funding and open interest",
    status: "live",
    statusNote: "Real-time",
    providers: "Bybit perps browser-direct; Binance perps via the relay; funding and open interest via ccxt",
    latency: "Real-time bars; funding and OI refreshed every 60 s",
    description: "Five shards along a common diagonal: price, funding, open interest, basis and liquidations.",
  },
];

export const crystalSrc = (i: number): string => `/crystals/form-${String(i + 1).padStart(2, "0")}.webp`;
/** 160 px copy for small uses (the dashboard emblem), made by scripts/make-thumbs.mjs. */
export const crystalThumb = (i: number): string => `/crystals/form-${String(i + 1).padStart(2, "0")}-sm.webp`;
