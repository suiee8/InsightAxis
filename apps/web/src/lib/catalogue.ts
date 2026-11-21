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
  status: "live" | "planned";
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
    statusNote: "Live now",
    providers: "Binance WebSocket (browser-direct) · ccxt history",
    latency: "Real-time",
    description:
      "Seven prisms grow from a shared base, like spot pairs around one quote asset. Live trades and klines stream straight from the exchange into your browser.",
  },
  {
    slug: "equities",
    code: "IA–02",
    name: "Equities",
    crystal: 1,
    crystalName: "Eclipse Core",
    kind: "Stocks and ETFs",
    status: "planned",
    statusNote: "Phase 2",
    providers: "yfinance (free, delayed, personal use); Polygon, Alpaca, Finnhub, Twelve Data via adapters",
    latency: "Delayed on the free provider",
    description: "Broad planes around a single dark core. Equity data arrives with the provider layer; free quotes are delayed and will be labelled as such.",
  },
  {
    slug: "forex",
    code: "IA–03",
    name: "Forex",
    crystal: 3,
    crystalName: "Twin Vector",
    kind: "Currency pairs",
    status: "planned",
    statusNote: "Phase 2",
    providers: "yfinance (delayed); Twelve Data, Finnhub, Polygon via adapters",
    latency: "Delayed on the free provider",
    description: "Two tapered prisms at slightly different angles, one per side of a pair.",
  },
  {
    slug: "commodities",
    code: "IA–04",
    name: "Commodities",
    crystal: 2,
    crystalName: "Lunar Bloom",
    kind: "Futures and spot proxies",
    status: "planned",
    statusNote: "Phase 2",
    providers: "yfinance continuous futures (delayed); paid feeds via adapters",
    latency: "Delayed on the free provider",
    description: "Eleven points open around a common center: metals, energy and agriculture around one macro cycle.",
  },
  {
    slug: "indices",
    code: "IA–05",
    name: "Indices",
    crystal: 4,
    crystalName: "Void Ring",
    kind: "Benchmarks",
    status: "planned",
    statusNote: "Phase 2",
    providers: "yfinance (delayed); paid feeds via adapters",
    latency: "Delayed on the free provider",
    description: "Ten cut segments around an open center, each one a constituent of the whole.",
  },
  {
    slug: "derivatives",
    code: "IA–06",
    name: "Derivatives",
    crystal: 5,
    crystalName: "Drift Array",
    kind: "Perpetuals: funding, open interest, liquidations",
    status: "planned",
    statusNote: "Phase 2",
    providers: "ccxt (Binance, Bybit, OKX) public endpoints",
    latency: "Real-time where the venue publishes it",
    description: "Five shards along a common diagonal: price, funding, open interest, basis and liquidations.",
  },
];

export const crystalSrc = (i: number): string => `/crystals/form-${String(i + 1).padStart(2, "0")}.webp`;
