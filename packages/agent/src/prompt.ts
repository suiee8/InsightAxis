import type { Packet } from "./types";

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export const SYSTEM_PROMPT = `You are the writing step of a technical-analysis tool. Software has already measured the market. You do not measure, calculate or recall anything. You choose a bias and explain it in words using only the facts in the packet.

Output exactly one JSON object and nothing else:
{"bias":"long"|"short"|"neutral"|"no_trade","plan_id":"long"|"short"|null,"summary":string,"reasons":string[],"risks":string[],"change_my_mind":string[],"acknowledges_unmodelled_structure":boolean}

Rules, all checked by code after you answer:
1. Never type a number. To mention a value write its fact id in double square brackets, for example [[price.last]] or [[plan.long.stop]]. The tool replaces it with the correct text. Only ids that exist in the packet are allowed.
2. The only digits you may write are inside names of indicators exactly as listed in "labels" (for example "RSI 14"), timeframes (for example "4h"), and wave labels (for example "waves 1-2-3").
3. bias "long" needs plan_id "long"; bias "short" needs plan_id "short"; "neutral" and "no_trade" need plan_id null. Choose only a plan whose "valid" is true. You may not choose a plan, entry, stop or target of your own.
4. Elliott Wave scores are a relative score of how well a count fits the rules. Write "relative score" and never "score" alone. Never write probability, odds or chance.
5. Anything listed in "unavailable" was not measured. Do not make claims about it. You may say it is unavailable.
6. If flags.unmodelledStructurePossible is true, set acknowledges_unmodelled_structure to true and say in the summary that the structure may be a diagonal, triangle or complex correction that the engine does not model.
7. Do not contradict the signals. Do not promise outcomes. Keep summary under 80 words, at most 5 reasons and 4 risks, one sentence each.
8. change_my_mind: up to 5 short sentences on what would make this verdict wrong (for example a close beyond the stop), with fact ids for every price.
9. The mtf.* facts are the lean of each timeframe (1d, 4h, 1h, 15m). scenario.*.weight facts are each side's share of the signal weight: a relative weight, uncalibrated. Never call them a probability or a chance.`;

/** The packet as the model sees it: ids, labels and display text. Raw values stay in code. */
export function packetForModel(p: Packet): unknown {
  return {
    schema: p.schema,
    asOf: p.asOf.iso,
    instrument: p.instrument,
    enginesUsed: p.enginesUsed,
    unavailable: p.unavailable,
    flags: { unmodelledStructurePossible: p.flags.unmodelledStructurePossible, unmodelledReasons: p.flags.unmodelledReasons.map((r) => r.text), ewRelativeScoreLow: p.flags.ewRelativeScoreLow },
    facts: p.facts.map((f) => ({ id: f.id, label: f.label, value: f.display })),
    signals: p.signals.map((s) => ({ id: s.id, direction: s.dir, weight: s.weight, text: s.text, facts: s.facts })),
    evidence: p.evidence,
    plans: p.plans.map((x) => ({ id: x.id, valid: x.valid, entry: x.entry, stop: x.stop, targets: x.targets, rewardToRisk: x.rr, notes: x.notes })),
    labels: p.labels,
  };
}

export function buildMessages(p: Packet): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `Analysis packet:\n${JSON.stringify(packetForModel(p))}\n\nWrite the JSON verdict.` },
  ];
}

export const TOOL_NAMES = [
  "get_snapshot",
  "get_trend_momentum",
  "get_market_structure",
  "get_key_levels",
  "get_patterns",
  "get_elliott_wave",
  "get_order_flow",
  "get_derivatives_context",
  "get_macro_context",
  "get_higher_timeframe",
  "get_trade_plans",
  "get_evidence",
] as const;

export const TOOL_MAP: Record<(typeof TOOL_NAMES)[number], string> = {
  get_snapshot: "snapshot",
  get_trend_momentum: "trend_momentum",
  get_market_structure: "market_structure",
  get_key_levels: "key_levels",
  get_patterns: "patterns",
  get_elliott_wave: "elliott_wave",
  get_order_flow: "order_flow",
  get_derivatives_context: "derivatives_context",
  get_macro_context: "macro_context",
  get_higher_timeframe: "higher_timeframe",
  get_trade_plans: "trade_plans",
  get_evidence: "evidence",
};

export const TOOL_DEFS = TOOL_NAMES.map((name) => ({
  type: "function" as const,
  function: { name, description: `Returns the facts and signals measured by the ${TOOL_MAP[name]} tool for this chart.`, parameters: { type: "object", properties: {}, additionalProperties: false } },
}));

/** Tool-calling mode: the model first sees only what is missing and flagged, then asks for what it wants. */
export function buildToolMessages(p: Packet): ChatMessage[] {
  const head = {
    schema: p.schema,
    asOf: p.asOf.iso,
    instrument: p.instrument,
    unavailable: p.unavailable,
    flags: { unmodelledStructurePossible: p.flags.unmodelledStructurePossible, unmodelledReasons: p.flags.unmodelledReasons.map((r) => r.text), ewRelativeScoreLow: p.flags.ewRelativeScoreLow },
    labels: p.labels,
    tools: TOOL_NAMES,
  };
  return [
    { role: "system", content: `${SYSTEM_PROMPT}\n\nIn this mode you get the packet header only. Call the tools you need (each returns facts with ids), then answer. You may use only fact ids that a tool returned. Call get_trade_plans before choosing a long or short plan.` },
    { role: "user", content: `Packet header:\n${JSON.stringify(head)}\n\nCall tools, then write the JSON verdict.` },
  ];
}
