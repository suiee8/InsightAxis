import type { Bar } from "@insightaxis/indicators";

/** Everything a number in a verdict can come from: one fact, produced by one tool, with its display text. */
export interface Fact {
  id: string;
  label: string;
  value: number | string | boolean;
  /** How the value is written. "score" always renders as "relative score N". */
  fmt: "price" | "pct" | "ratio" | "int" | "score" | "text" | "bool" | "volume";
  display: string;
  tool: string;
}

export type UnavailableId = "volume_delta" | "cvd" | "order_book_imbalance" | "derivatives" | "macro" | "higher_timeframe";

export interface Unavailable {
  id: UnavailableId;
  reason: string;
}

export interface Signal {
  id: string;
  dir: "bull" | "bear";
  weight: number;
  text: string;
  facts: string[];
}

export interface ToolResult {
  tool: string;
  version: string;
  facts: Fact[];
  signals: Signal[];
  unavailable: Unavailable[];
  /** Extra structure other tools need (levels, candidates), not shown to the model. */
  data?: Record<string, unknown>;
}

export interface Plan {
  id: "long" | "short";
  side: "long" | "short";
  /** Valid when the stop is at least 0.5 ATR away and the first target pays at least 1R. */
  valid: boolean;
  /** Fact ids for the numbers of the plan. */
  entry: string;
  stop: string;
  /** Fact id of the Elliott Wave invalidation level the stop sits beyond, when there is one. */
  invalidation: string | null;
  targets: string[];
  rr: string[];
  notes: string[];
}

export interface EngineUsed {
  id: string;
  version: string;
}

export interface Flags {
  unmodelledStructurePossible: boolean;
  unmodelledReasons: { code: string; text: string }[];
  ewRelativeScoreLow: boolean;
}

export interface Evidence {
  bull: number;
  bear: number;
  /** (bull - bear) / (bull + bear), in [-1, 1]; 0 when there is no evidence. */
  balance: number;
  count: number;
}

export interface Packet {
  schema: "insightaxis.packet/1";
  asOf: { t: number; iso: string };
  instrument: { symbol: string; venue: string; timeframe: string; assetClass: string; marketType: string; delayed: boolean; precision: number };
  enginesUsed: EngineUsed[];
  unavailable: Unavailable[];
  flags: Flags;
  facts: Fact[];
  signals: Signal[];
  evidence: Evidence;
  plans: Plan[];
  /** Phrases that name an indicator with its parameters ("RSI 14"): allowed in text although they contain numbers. */
  labels: string[];
}

export interface BookSample {
  obi: number;
  bid: number;
  ask: number;
  levels: number;
  samples: number;
}

export interface DerivativesInput {
  funding_rate: number | null;
  next_funding_time?: number | null;
  open_interest: number | null;
  open_interest_unit?: string | null;
}

export interface MacroInput {
  quotes: { id: string; label: string; last: number; changePct: number | null; delayed: boolean }[];
}

export interface Instrument {
  symbol: string;
  venue: string;
  assetClass: string;
  marketType: string;
  delayed: boolean;
  precision: number;
  transport: string;
}

export interface Fetchers {
  /** Live order-book sample (Binance spot only); null when there is no depth feed. */
  book?: (() => Promise<BookSample | null>) | undefined;
  derivatives?: (() => Promise<DerivativesInput | null>) | undefined;
  macro?: (() => Promise<MacroInput | null>) | undefined;
}

export interface ToolContext {
  instrument: Instrument;
  timeframe: string;
  tfMs: number;
  /** Closed bars, oldest first. */
  bars: readonly Bar[];
  /** Last traded price now (the forming bar's close), or the last close. */
  lastPrice: number;
  /** Closed bars of a higher timeframe, if loaded. */
  htf?: { timeframe: string; bars: readonly Bar[] } | undefined;
  fetchers: Fetchers;
  now: number;
}

export type Bias = "long" | "short" | "neutral" | "no_trade";

export interface ProviderRef {
  id: string;
  label: string;
  preset: string;
  model: string;
}

export interface Attempt {
  provider: string;
  model: string;
  ok: boolean;
  error?: string | undefined;
  ms?: number | undefined;
}

export interface Verdict {
  id: string;
  createdAt: number;
  symbol: string;
  venue: string;
  timeframe: string;
  asOf: number;
  /** "model": a model wrote the text and it passed the validator. "engine": built from the tools alone. */
  source: "model" | "engine";
  /** The provider and model that wrote the text, or null for an engine-only verdict. */
  provider: ProviderRef | null;
  attempts: Attempt[];
  /** Why the verdict is engine-only, when it is. */
  fallbackReason: string | null;
  bias: Bias;
  /** Chosen by rule from the evidence, not by a model. */
  confidence: "low" | "medium" | "high";
  plan: { side: "long" | "short"; entry: number; stop: number; invalidation: number | null; targets: number[]; rr: number[]; basis: string[] } | null;
  summary: string;
  reasons: string[];
  risks: string[];
  caveats: string[];
  flags: Flags;
  unavailable: Unavailable[];
  enginesUsed: EngineUsed[];
  evidence: Evidence;
  packetHash: string;
  /** Every fact the tools measured for this verdict, by id. The text and plan use these and nothing else. */
  facts: Fact[];
  validation: { ok: boolean; issues: { code: string; detail: string }[]; retried: boolean };
}
