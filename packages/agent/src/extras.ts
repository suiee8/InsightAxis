import type { Candidate, DegreeId } from "@insightaxis/ew-engine";
import type { MtfRow } from "./mtf";
import type { Bias, Fact, Packet, Plan, Signal, ToolResult } from "./types";

/**
 * The parts of the verdict the brief asks for beyond bias and plan. All of them are computed from the packet by code:
 * a model never sets a weight, a score, a level or a factor. Weights and scores are relative weights of the evidence,
 * not probabilities, and are labelled "uncalibrated" until the ledger or a replay can calibrate them.
 */

export const UNCALIBRATED = "relative weight, uncalibrated";

// ---- confidence 0-100 -----------------------------------------------------------------------------

/** Signals needed before the confidence can reach its full range. Fewer signals scale it down. */
const FULL_COVERAGE_SIGNALS = 8;
/** An unmodelled Elliott Wave structure or an opposing higher timeframe keeps confidence below "high". */
const CAP_BELOW_HIGH = 64;

export interface Confidence {
  /** 0-100, a relative weight of the evidence for the verdict's side. Not a probability. */
  score: number;
  level: "low" | "medium" | "high";
  /** The top three signals behind it, strongest first. */
  factors: { text: string; dir: "bull" | "bear"; weight: number; facts: string[] }[];
  /** What capped the score, if anything. */
  caps: string[];
}

/** The strongest higher-timeframe signal (mtf rows, or the single higher timeframe tool). */
function topHtf(packet: Packet): Signal | undefined {
  return [...packet.signals].filter((s) => /^(htf|mtf)\./.test(s.id)).sort((a, b) => b.weight - a.weight)[0];
}

export function confidenceOf(packet: Packet, bias: Bias, missingHigherTimeframes = false): Confidence {
  const { balance, count } = packet.evidence;
  const directional = bias === "long" || bias === "short";
  const aligned = bias === "long" ? balance : bias === "short" ? -balance : Math.abs(balance);
  let score = Math.round(100 * Math.max(0, aligned) * Math.min(1, count / FULL_COVERAGE_SIGNALS));
  const caps: string[] = [];
  if (directional && missingHigherTimeframes && score > CAP_BELOW_HIGH) {
    caps.push("capped below high: higher-timeframe evidence is unavailable");
    score = CAP_BELOW_HIGH;
  }
  if (directional && packet.flags.unmodelledStructurePossible && score > CAP_BELOW_HIGH) {
    score = CAP_BELOW_HIGH;
    caps.push("capped below high: the Elliott Wave structure may be unmodelled");
  }
  const htf = topHtf(packet);
  if (directional && htf && (htf.dir === "bull") !== (bias === "long") && score > CAP_BELOW_HIGH) {
    score = CAP_BELOW_HIGH;
    caps.push("capped below high: the strongest higher timeframe disagrees");
  }
  const level = !directional ? "low" : score >= 65 ? "high" : score >= 35 ? "medium" : "low";
  const want = bias === "long" ? "bull" : bias === "short" ? "bear" : null;
  const factors = [...packet.signals]
    .filter((s) => want === null || s.dir === want)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .map((s) => ({ text: s.text, dir: s.dir, weight: s.weight, facts: s.facts }));
  return { score, level, factors, caps };
}

// ---- scenarios -------------------------------------------------------------------------------------

export interface Scenario {
  role: "primary" | "alternate";
  side: "long" | "short";
  /** Share of the signal weight on this side, 0-100. Relative weight, uncalibrated. */
  weight: number;
  weightFact: string;
  /** The tools judged this side's plan valid (stop far enough, first target at least 1R). */
  planValid: boolean;
  /** Placeholder text: what this scenario expects. */
  text: string;
  /** Placeholder text: what ends it. */
  invalidation: string;
}

export function scenariosOf(packet: Packet, bias: Bias): Scenario[] {
  const byPlan = new Map(packet.plans.map((p) => [p.side, p]));
  const long = Number(packet.facts.find((f) => f.id === "scenario.long.weight")?.value ?? 50);
  const primary: "long" | "short" = bias === "long" || bias === "short" ? bias : long >= 50 ? "long" : "short";
  const make = (side: "long" | "short", role: Scenario["role"]): Scenario => {
    const p = byPlan.get(side);
    const t1 = p?.targets[0];
    return {
      role,
      side,
      weight: side === "long" ? long : 100 - long,
      weightFact: `scenario.${side}.weight`,
      planValid: Boolean(p?.valid),
      text: p && t1 ? `Price ${side === "long" ? "rises" : "falls"} from the entry zone [[${p.entryLow}]] to [[${p.entryHigh}]] towards [[${t1}]].` : `Price moves ${side === "long" ? "up" : "down"}.`,
      invalidation: p ? `A close beyond [[${p.stop}]].` : "No plan was built for this side.",
    };
  };
  const alt = primary === "long" ? "short" : "long";
  return [make(primary, "primary"), make(alt, "alternate")];
}

// ---- what would change my mind ---------------------------------------------------------------------

const has = (packet: Packet, id: string): boolean => packet.facts.some((f) => f.id === id);

/** Placeholder sentences, built by code. A model may write its own list; it goes through the same validator. */
export function changeMindOf(packet: Packet, bias: Bias, plan: Plan | undefined): string[] {
  const out: string[] = [];
  if (plan) {
    out.push(`A close beyond the stop at [[${plan.stop}]].`);
    if (plan.invalidation) out.push(`A close beyond the Elliott Wave invalidation level at [[${plan.invalidation}]].`);
  }
  if (bias === "long" && has(packet, "swing.low.last")) out.push("A break below the latest swing low at [[swing.low.last]].");
  if (bias === "short" && has(packet, "swing.high.last")) out.push("A break above the latest swing high at [[swing.high.last]].");
  if (bias === "long" || bias === "short") {
    const tf = ["1d", "4h", "1h"].find((t) => has(packet, `mtf.${t}.bias`) && t !== packet.instrument.timeframe);
    if (tf) out.push(`The ${tf} lean turning ${bias === "long" ? "short" : "long"} (now [[mtf.${tf}.bias]]).`);
  } else {
    if (has(packet, "lvl.res1")) out.push("A close above [[lvl.res1]] with the evidence turning long.");
    if (has(packet, "lvl.sup1")) out.push("A close below [[lvl.sup1]] with the evidence turning short.");
    out.push("The evidence balance moving far enough to lean one way (now [[evidence.balance]]).");
  }
  return out.slice(0, 5);
}

// ---- Elliott Wave summary --------------------------------------------------------------------------

export interface EwCount {
  type: string;
  waves: string;
  status: string;
  /** Rendered "relative score N" text, never a probability. */
  score: string;
  invalidation: string;
}

export interface EwSummary {
  degree: DegreeId;
  primary: EwCount | null;
  alternate: EwCount | null;
}

export function ewSummaryOf(byId: ReadonlyMap<string, Fact>): EwSummary[] {
  const d = (id: string): string | null => byId.get(id)?.display ?? null;
  return (["major", "intermediate", "minor"] as const).map((degree) => {
    const p = d(`ew.${degree}.type`);
    const a = d(`ew.${degree}.alt.type`);
    const inv = (k: string): string => {
      const f = byId.get(k);
      const side = /below/.test(f?.label ?? "") ? "below" : "above";
      return f ? `close ${side} ${f.display}` : "n/a";
    };
    return {
      degree,
      primary: p ? { type: p, waves: d(`ew.${degree}.waves`) ?? "", status: d(`ew.${degree}.status`) ?? "", score: d(`ew.${degree}.score`) ?? "", invalidation: inv(`ew.${degree}.invalidation`) } : null,
      alternate: a ? { type: a, waves: d(`ew.${degree}.alt.waves`) ?? "", status: "", score: d(`ew.${degree}.alt.score`) ?? "", invalidation: inv(`ew.${degree}.alt.invalidation`) } : null,
    };
  });
}

// ---- chart overlay spec ----------------------------------------------------------------------------

export type OverlayGroup = "plan" | "levels" | "ew" | "patterns" | "fibonacci" | "paper" |
  "clusters" | "profile" | "supply" | "channel" | "forecast" | "state" | "position";
export type OverlayTone = "entry" | "stop" | "target" | "invalidation" | "resistance" | "support" | "zone" | "wave" | "pattern" | "risk" | "reward";

export interface OverlayItem {
  id: string;
  group: OverlayGroup;
  kind: "line" | "zone" | "path";
  tone: OverlayTone;
  label: string;
  from?: number;
  /** line */
  price?: number;
  /** zone */
  low?: number;
  high?: number;
  /** path (wave counts): bar time in ms and price */
  points?: { t: number; price: number; label: string }[];
  /** Every price above is one of these facts. */
  facts: string[];
}

export const OVERLAY_GROUPS: { id: OverlayGroup; label: string }[] = [
  { id: "plan", label: "Plan: entry zone, stop, targets" },
  { id: "levels", label: "Key levels" },
  { id: "ew", label: "Elliott Wave counts" },
  { id: "patterns", label: "Chart pattern levels" },
  { id: "fibonacci", label: "Fibonacci levels" },
  { id: "clusters", label: "Swing clusters" },
  { id: "profile", label: "Volume profile" },
  { id: "supply", label: "Supply and demand" },
  { id: "channel", label: "Trend channel" },
  { id: "forecast", label: "Volatility forecast" },
  { id: "state", label: "Regime and trend" },
  { id: "position", label: "Paper position" },
  { id: "paper", label: "Paper model levels" },
];

export function overlayOf(packet: Packet, results: readonly ToolResult[], plan: Plan | undefined): OverlayItem[] {
  const byId = new Map(packet.facts.map((f) => [f.id, f]));
  const num = (id: string): number | null => {
    const v = byId.get(id)?.value;
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const items: OverlayItem[] = [];
  const line = (id: string, group: OverlayGroup, tone: OverlayTone, label: string, fact: string): void => {
    const p = num(fact);
    if (p !== null) items.push({ id, group, kind: "line", tone, label: `${label} ${byId.get(fact)?.display ?? ""}`.trim(), price: p, facts: [fact] });
  };
  if (plan) {
    const lo = num(plan.entryLow);
    const hi = num(plan.entryHigh);
    if (lo !== null && hi !== null) items.push({ id: "plan.entry_zone", group: "plan", kind: "zone", tone: "entry", label: `${plan.side} entry zone`, low: Math.min(lo, hi), high: Math.max(lo, hi), facts: [plan.entryLow, plan.entryHigh] });
    line("plan.stop", "plan", "stop", "Stop", plan.stop);
    plan.targets.forEach((t, i) => line(`plan.t${i + 1}`, "plan", "target", `TP${i + 1}`, t));
    if (plan.invalidation) line("plan.invalidation", "plan", "invalidation", "EW invalidation", plan.invalidation);
  }
  for (let i = 1; i <= 3; i++) {
    line(`lvl.res${i}`, "levels", "resistance", byId.get(`lvl.res${i}`)?.label ?? `Resistance ${i}`, `lvl.res${i}`);
    line(`lvl.sup${i}`, "levels", "support", byId.get(`lvl.sup${i}`)?.label ?? `Support ${i}`, `lvl.sup${i}`);
  }
  const zlo = num("zone.in.bottom");
  const zhi = num("zone.in.top");
  if (zlo !== null && zhi !== null) items.push({ id: "zone.in", group: "levels", kind: "zone", tone: "zone", label: `${byId.get("zone.in")?.display ?? "zone"} price is in`, low: zlo, high: zhi, facts: ["zone.in.bottom", "zone.in.top"] });
  const ew = results.find((r) => r.tool === "elliott_wave")?.data as { top?: Partial<Record<DegreeId, Candidate>> } | undefined;
  for (const d of ["major", "intermediate"] as const) {
    const cand = ew?.top?.[d];
    if (!cand) continue;
    const facts = cand.points.map((_, i) => `ew.${d}.pt${i}`).filter((f) => byId.has(f));
    if (facts.length !== cand.points.length) continue;
    items.push({ id: `ew.${d}`, group: "ew", kind: "path", tone: "wave", label: `${d} ${cand.type} ${cand.dir}`, points: cand.points.map((p) => ({ t: p.t, price: p.price, label: p.label })), facts });
    line(`ew.${d}.invalidation`, "ew", "invalidation", `${d} count invalid`, `ew.${d}.invalidation`);
  }
  line("chart.level", "patterns", "pattern", `${byId.get("chart.kind")?.display ?? "pattern"} breakout`, "chart.level");
  line("chart.target", "patterns", "target", `${byId.get("chart.kind")?.display ?? "pattern"} measured move`, "chart.target");
  return items;
}

// ---- bias label -------------------------------------------------------------------------------------

export type BiasLabel = "Strong Long" | "Long" | "Neutral" | "Short" | "Strong Short" | "No Trade";

/** "Strong" only when the confidence is high AND the ledger has proven calibration for high-confidence verdicts. */
export function biasLabelOf(bias: Bias, level: Confidence["level"], strongOpen: boolean): BiasLabel {
  if (bias === "no_trade") return "No Trade";
  if (bias === "neutral") return "Neutral";
  const strong = strongOpen && level === "high";
  return bias === "long" ? (strong ? "Strong Long" : "Long") : strong ? "Strong Short" : "Short";
}

export type { MtfRow };

// ---- setup type (for ledger and replay breakdowns) -------------------------------------------------

export type SetupType = "chart pattern breakout" | "structure reversal (CHoCH)" | "liquidity sweep" | "trend continuation" | "mixed signals" | "none";

/**
 * One label per verdict, by fixed precedence, so statistics can be grouped. Neutral and no-trade verdicts are "none".
 * The rules read only the packet's signals and facts.
 */
export function setupOf(packet: Packet, bias: Bias): SetupType {
  if (bias !== "long" && bias !== "short") return "none";
  const want = bias === "long" ? "bull" : "bear";
  const sig = (id: string): boolean => packet.signals.some((s) => s.id === id && s.dir === want);
  const up = bias === "long";
  if (sig(up ? "chart.bull" : "chart.bear")) return "chart pattern breakout";
  const kind = String(packet.facts.find((f) => f.id === "structure.last.kind")?.value ?? "");
  if (sig(up ? "structure.break.up" : "structure.break.down") && kind.startsWith("CHoCH")) return "structure reversal (CHoCH)";
  if (sig(up ? "sweep.low" : "sweep.high")) return "liquidity sweep";
  if (sig(up ? "st.up" : "st.down") && sig(up ? "structure.up" : "structure.down")) return "trend continuation";
  return "mixed signals";
}

/** The chart pattern behind the verdict, if a confirmed one is in the packet. */
export function patternOf(packet: Packet): string {
  return String(packet.facts.find((f) => f.id === "chart.kind")?.value ?? "none");
}

/** The intermediate-degree wave type (impulse, zigzag, flat), else "none". */
export function waveTypeOf(packet: Packet): string {
  const v = packet.facts.find((f) => f.id === "ew.intermediate.type")?.value;
  return typeof v === "string" ? (v.split(" ")[0] ?? "none") : "none";
}
