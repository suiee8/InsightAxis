export const MIN_PHASE12_SAMPLE = 30;
export const PHASE12_INTERVALS = ["4h", "1d"] as const;
export const PHASE12_FILTERS = ["symbol", "timeframe", "setup", "outcome", "regime"] as const;

export type Provenance = {
  id: string;
  source: "Live paper" | "Replayed" | "Backtest" | "Benchmark";
  n: number | null;
  first: number | null;
  last: number | null;
  updated: number | null;
  fingerprint: string | null;
  venue?: string;
  symbol?: string;
  timeframe?: string;
  open?: number;
  strategy?: string;
  observed_mean_r?: number | null;
  provenance?: { code_commit?: string; data_sha256?: string; archive_receipt_sha256?: string };
  performance?: {
    trade_count: number;
    [key: string]: unknown;
  } | null;
};
export type Series = {
  resolved: number;
  decisions: number;
  equity_r: number[];
  r_histogram: Record<string, number>;
  regime_coverage: Record<string, number>;
  mean_r: number | null;
  mean_r_95: [number, number] | null;
  win_rate: number | null;
  win_95: [number, number] | null;
  drawdown_r: number | null;
  sharpe: number | null;
  sharpe_95: [number, number] | null;
  annualized_daily_volatility_r: number | null;
};
export type Group = {
  label: string; n: number; first: number | null; last: number | null;
  win_rate?: number; win_ci?: [number, number]; mean_r?: number; mean_ci?: [number, number]; mean_cost_r?: number | null;
};
export type Trade = {
  id: string; created_at: number; exit_ts: number | null; symbol: string; timeframe: string; venue: string;
  entry: number | null; stop: number | null; target1: number | null; exit_price: number | null;
  bias: string | null; confidence: string | null; model: string | null; source?: string;
  setup: string | null; outcome: string | null; regime: string | null; net_r: number | null;
  cost_r?: number | null; fingerprint: string | null; run_id?: string;
};
export type Scope = {
  meta: Provenance;
  stress: Record<string, Series>;
  groups: Record<string, Group[]>;
  trades: Trade[];
};
export type PageOfTrades = Scope & { filtered: number; page: number; pageSize: number; facets: Record<string, string[]> };
export type Coverage = {
  market: string; symbol: string; timeframe: string; first: string; end: string;
  receipts: number; checksum_verified: number; flagged: number;
};
export type Watch = {
  venue: string; symbol: string; timeframe: string; enabled: boolean; started_at: number | null;
  checked_at: number | null; last_bar: number | null; next_at: number | null;
};
export type Activity = {
  source: "Live paper"; population: string; provider: string; model: string | null; n: number; plans: number;
  no_trade: number; first: number; last: number; fingerprint: string | null; reasons: Record<string, number>;
};
export type Pool = Provenance & {
  markets: number; block_days: number; calendar_blocks: number;
  stress: Record<string, { drawdown: number | null; annualized_vol: number | null; sharpe: number | null; sharpe_95: [number, number] | null }>;
};
export type Phase12Index = {
  contract: 1; updated: number; paper: Provenance; replays: Provenance[]; backtests: Provenance[];
  activity: Activity[]; coverage: Coverage[]; pools: Record<string, Pool>; watches: Watch[]; minimum: number;
  paper_scopes?: Provenance[]; replay_groups?: Record<string, Group[]>;
  watched_paper?: Provenance;
  benchmarks?: Benchmark[];
};
export type Benchmark = Provenance & {
  days: number; net_return: number; drawdown: number; volatility: number; sharpe: number;
  sharpe_95: [number, number] | null; mean_r: number | null; mean_r_95: [number, number] | null;
  equity: number[];
};
export type Batch = {
  state: string; eta_seconds: number | null; peak_rss_mib: number | null;
  jobs: { symbol: string; timeframe: string; status: string; seconds?: number; completed?: number | null; total?: number | null; detail?: string }[];
};
export type Freshness = {
  checked_at: number;
  rows: { symbol: string; venue: string; interval: string; last_close: number | null; state: "fresh" | "stale" | "unavailable" }[];
};

export const timeLabel = (stamp: number | null | undefined) =>
  stamp == null ? "Unrecorded" : new Date(stamp).toISOString().replace("T", " ").slice(0, 16) + " UTC";
export const pctLabel = (value: number | null | undefined) => value == null ? "Unrecorded" : `${(value * 100).toFixed(1)}%`;
export const numberLabel = (value: number | null | undefined, digits = 2) => value == null ? "Unrecorded" : value.toFixed(digits);
export const intervalLabel = (value: [number, number] | null | undefined, format = numberLabel) =>
  value ? `${format(value[0])} to ${format(value[1])}` : "Unrecorded";
