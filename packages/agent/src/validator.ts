import type { Bias, Packet, UnavailableId } from "./types";

export interface ModelOutput {
  bias: Bias;
  plan_id: "long" | "short" | null;
  summary: string;
  reasons: string[];
  risks: string[];
  acknowledges_unmodelled_structure?: boolean;
  /** What would make the verdict wrong. Optional; the engine supplies a list when the model does not. */
  change_my_mind?: string[];
}

export interface Issue {
  code: string;
  detail: string;
}

export const PLACEHOLDER = /\[\[([A-Za-z0-9_.:-]+)\]\]/g;

const KEYS = new Set(["bias", "plan_id", "summary", "reasons", "risks", "acknowledges_unmodelled_structure", "change_my_mind"]);
const BIASES = new Set(["long", "short", "neutral", "no_trade"]);

/** Words that turn a rule-fit score into a chance. */
const PROBABILITY = /\b(probabilit\w*|probabl[ey]|odds|chances?|likelihood)\b/i;
const OVERCLAIM = /\b(guarantee[sd]?|risk[- ]free|cannot fail|will definitely|certain to)\b/i;
const BARE_SCORE = /(?<!relative )\bscores?\b/i;

/** What is written about each input a claim could rest on, per input the packet may mark unavailable. */
const TOPICS: Record<UnavailableId, RegExp> = {
  volume_delta: /\b(volume delta|delta volume|net delta|buy\/sell volume|taker[- ](buy|sell)\w*|buying volume|selling volume|aggressive (buy|sell)\w*)\b/i,
  cvd: /\b(cvd|cumulative (volume )?delta)\b/i,
  order_book_imbalance: /\b(order[- ]?book|book imbalance|\bobi\b|bid[- ]heavy|ask[- ]heavy|depth imbalance|bid\/ask (size|imbalance)|bids? outweigh\w*|asks? outweigh\w*)/i,
  derivatives: /\b(funding|open interest|perpetuals?|\boi\b|crowded[- ](long|short)s?)\b/i,
  macro: /\b(vix|dxy|dollar index|treasury|yields?|s&p|macro\w*|nasdaq)\b/i,
  higher_timeframe: /\b(higher[- ]time[- ]?frames?|htf)\b/i,
};

/** A sentence that says an input is missing is not a claim from it. */
const NEGATION = /\b(unavailable|not available|no data|n\/a|cannot|can't|without|missing|lacks?|isn't|aren't|not\b|no\b)/i;

/** Allowed in text although they contain digits. */
const TIMEFRAME = /\b\d{1,2}(?:m|h|d|w|mo)\b/gi;
const WAVES = /\bwaves?\s+(?:\d|[A-C])(?:\s*[-\u2013]\s*(?:\d|[A-C]))*(?:\s*\(\s*[-\u2013]\s*\d(?:\s*[-\u2013]\s*\d)*\s*\))?/gi;
const WAVE_SEQ = /\b\d(?:\s*[-\u2013]\s*\d){1,4}(?:\s*\(\s*[-\u2013]\s*\d(?:\s*[-\u2013]\s*\d)*\s*\))?/g;

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Splits a list of facts text into the sentences a topic check should look at. */
const sentences = (t: string): string[] => t.split(/(?<=[.!?;])\s+|\n+/).filter((x) => x.trim().length > 0);

export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1] as string);
}

function stripAllowed(text: string, labels: readonly string[]): string {
  let t = text.replace(PLACEHOLDER, " ");
  const sorted = [...labels].sort((a, b) => b.length - a.length);
  for (const l of sorted) t = t.replace(new RegExp(esc(l), "gi"), " ");
  return t.replace(TIMEFRAME, " ").replace(WAVES, " ").replace(WAVE_SEQ, " ");
}

/** True when a bare number is still left in the text. */
export function bareNumber(text: string, labels: readonly string[]): string | null {
  const m = stripAllowed(text, labels).match(/[+-]?\$?\d[\d,]*(?:\.\d+)?%?|\b(?:percent|per cent)\b/i);
  return m ? m[0] : null;
}

/**
 * Checks what a model wrote before anyone sees it. Returns every problem found; an empty list means the output
 * may be shown. `delivered`, when given (tool-calling mode), restricts placeholders to facts the model was sent.
 */
export function validate(raw: unknown, packet: Packet, delivered?: ReadonlySet<string>): { issues: Issue[]; output: ModelOutput | null } {
  const issues: Issue[] = [];
  const add = (code: string, detail: string): void => void issues.push({ code, detail });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    add("shape", "The answer must be one JSON object.");
    return { issues, output: null };
  }
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!KEYS.has(k)) add("unknown_key", `Unknown key "${k}".`);
  const bias = o.bias;
  if (typeof bias !== "string" || !BIASES.has(bias)) add("bias", 'bias must be "long", "short", "neutral" or "no_trade".');
  const planId = o.plan_id ?? null;
  if (planId !== null && planId !== "long" && planId !== "short") add("plan_id", 'plan_id must be "long", "short" or null.');
  if (typeof o.summary !== "string" || o.summary.trim() === "") add("summary", "summary must be a non-empty string.");
  for (const k of ["reasons", "risks"] as const) {
    const v = o[k];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) add(k, `${k} must be a list of strings.`);
    else if (v.length > 6) add(k, `${k} has more than 6 items.`);
  }
  if (o.change_my_mind !== undefined) {
    const v = o.change_my_mind;
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) add("change_my_mind", "change_my_mind must be a list of strings.");
    else if (v.length > 5) add("change_my_mind", "change_my_mind has more than 5 items.");
  }
  if (o.acknowledges_unmodelled_structure !== undefined && typeof o.acknowledges_unmodelled_structure !== "boolean") add("ack_type", "acknowledges_unmodelled_structure must be true or false.");
  if (issues.some((i) => ["shape", "bias", "summary", "reasons", "risks", "plan_id", "change_my_mind"].includes(i.code))) return { issues, output: null };

  const out: ModelOutput = {
    bias: bias as Bias,
    plan_id: planId as ModelOutput["plan_id"],
    summary: o.summary as string,
    reasons: o.reasons as string[],
    risks: o.risks as string[],
    ...(typeof o.acknowledges_unmodelled_structure === "boolean" ? { acknowledges_unmodelled_structure: o.acknowledges_unmodelled_structure } : {}),
    ...(Array.isArray(o.change_my_mind) ? { change_my_mind: o.change_my_mind as string[] } : {}),
  };

  // Bias and plan agree, and the plan is one the tools judged valid.
  const plan = out.plan_id ? packet.plans.find((p) => p.id === out.plan_id) : undefined;
  if ((out.bias === "long" || out.bias === "short") && out.plan_id !== out.bias) add("bias_plan_mismatch", `bias "${out.bias}" needs plan_id "${out.bias}".`);
  if ((out.bias === "neutral" || out.bias === "no_trade") && out.plan_id !== null) add("bias_plan_mismatch", `bias "${out.bias}" needs plan_id null.`);
  if (out.plan_id && !plan) add("plan_unknown", `There is no plan "${out.plan_id}".`);
  if (plan && !plan.valid) add("plan_invalid", `The ${plan.id} plan is not valid (stop too close or reward under 1R). Choose no_trade or the other plan.`);
  if (plan && delivered && !delivered.has(plan.entry)) add("plan_not_delivered", `The ${plan.id} plan was not requested from the trade_plans tool.`);
  const bal = packet.evidence.balance;
  if (out.bias === "long" && bal <= -0.25) add("against_evidence", "The tools' evidence balance is bearish; a long bias contradicts it.");
  if (out.bias === "short" && bal >= 0.25) add("against_evidence", "The tools' evidence balance is bullish; a short bias contradicts it.");

  if (packet.flags.unmodelledStructurePossible && out.acknowledges_unmodelled_structure !== true) {
    add("unmodelled_ack", "The packet flags that the Elliott Wave structure may be unmodelled (diagonal, triangle, complex correction or weak fit). Set acknowledges_unmodelled_structure to true and say it in the text.");
  }

  if (packet.flags.unmodelledStructurePossible) {
    const said = [out.summary, ...out.reasons, ...out.risks, ...(out.change_my_mind ?? [])].some((t) => /\bunmodel+ed\b|\bdiagonal\b|\btriangle\b|complex correction|does not model/i.test(t));
    if (!said) add("unmodelled_text", "The packet flags an unmodelled Elliott Wave structure, but the text does not say so. Say that the structure may be a diagonal, triangle or complex correction that the engine does not model.");
  }

  const known = new Set(packet.facts.map((f) => f.id));
  const unavailable = packet.unavailable.map((u) => u.id);
  const fields: [string, string][] = [["summary", out.summary], ...out.reasons.map((t, i): [string, string] => [`reasons[${i}]`, t]), ...out.risks.map((t, i): [string, string] => [`risks[${i}]`, t]), ...(out.change_my_mind ?? []).map((t, i): [string, string] => [`change_my_mind[${i}]`, t])];
  for (const [where, text] of fields) {
    for (const id of placeholdersIn(text)) {
      if (!known.has(id)) add("unknown_fact", `${where}: [[${id}]] is not a fact in the packet.`);
      else if (delivered && !delivered.has(id)) add("fact_not_delivered", `${where}: [[${id}]] was not returned by a tool you called.`);
    }
    const n = bareNumber(text, packet.labels);
    if (n) add("bare_number", `${where}: "${n}" is a number written by hand. Use a [[fact_id]] placeholder.`);
    const p = text.replace(PLACEHOLDER, " ").match(PROBABILITY);
    if (p) add("probability_word", `${where}: "${p[0]}". Elliott Wave scores are relative scores of rule fit, not probabilities.`);
    if (BARE_SCORE.test(text.replace(PLACEHOLDER, " "))) add("score_wording", `${where}: say "relative score", never just "score".`);
    const oc = text.match(OVERCLAIM);
    if (oc) add("overclaim", `${where}: "${oc[0]}" promises an outcome.`);
    for (const u of unavailable) {
      for (const s of sentences(text)) if (TOPICS[u].test(s) && !NEGATION.test(s)) add("unavailable_claim", `${where}: claims something about ${u.replace(/_/g, " ")}, which is unavailable for this instrument.`);
    }
  }
  return { issues, output: out };
}
