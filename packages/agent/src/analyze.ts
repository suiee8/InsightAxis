import { computeEngines, type Computed } from "./engines";
import { biasLabelOf, changeMindOf, confidenceOf, ewSummaryOf, overlayOf, patternOf, scenariosOf, setupOf, UNCALIBRATED, waveTypeOf } from "./extras";
import { mtfTool, type MtfRow } from "./mtf";
import { engineOutput } from "./engineVerdict";
import { buildPacket, hashPacket } from "./packet";
import { plansTool, planFacts } from "./plans";
import { buildMessages, buildToolMessages, TOOL_DEFS, TOOL_MAP, TOOL_NAMES, type ChatMessage } from "./prompt";
import { caveatsFor, renderText } from "./render";
import {
  derivativesTool,
  elliottTool,
  higherTimeframeTool,
  keyLevelsTool,
  macroTool,
  marketStructureTool,
  orderFlowTool,
  patternsTool,
  snapshotTool,
  trendMomentumTool,
} from "./tools";
import type { Attempt, Fact, Fetchers, Instrument, Packet, ProviderRef, ToolContext, ToolResult, Verdict } from "./types";
import { validate, type Issue, type ModelOutput } from "./validator";
import type { Bar } from "@insightaxis/indicators";

export const MIN_BARS = 120;
export const MAX_TOOL_ROUNDS = 4;
const TF_MINUTES: Record<string, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "2h": 120, "4h": 240, "6h": 360, "12h": 720, "1d": 1440 };

export type LlmResult =
  | { ok: true; message: ChatMessage; provider: ProviderRef; attempts: Attempt[] }
  | { ok: false; code: string; error: string; attempts: Attempt[] };

export interface LlmRequest {
  messages: ChatMessage[];
  /** Present only in model-driven tool-calling mode. The server may refuse it (code "tools_not_allowed"). */
  tools?: typeof TOOL_DEFS;
}

export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmResult>;
}

export interface AnalyzeInput {
  instrument: Instrument;
  timeframe: string;
  tfMs: number;
  /** Closed bars, oldest first. */
  bars: readonly Bar[];
  lastPrice?: number;
  htf?: { timeframe: string; bars: readonly Bar[] } | undefined;
  /** Bars for the per-timeframe table. When given, it replaces `htf`. */
  mtf?: { timeframe: string; bars: readonly Bar[] }[] | undefined;
  /** The ledger's calibration gate for "Strong". Absent or closed: no verdict is labelled Strong. */
  strongGate?: { open: boolean; reason: string } | null;
  requireHigherTimeframeForHighConfidence?: boolean;
  fetchers?: Fetchers;
  now?: number;
  /** Null or omitted: engine-only verdict. */
  llm?: LlmClient | null;
  /** Let the model call the tools itself. The server still decides whether a provider may. Default false. */
  toolCalling?: boolean;
}

export interface Prepared {
  ctx: ToolContext;
  results: ToolResult[];
  packet: Packet;
  hash: string;
  atr: readonly number[];
}

/** Runs every tool on the backend and assembles the analysis packet. No model is involved. */
export async function prepare(input: AnalyzeInput): Promise<Prepared> {
  if (input.bars.length < MIN_BARS) throw new Error(`Need at least ${MIN_BARS} closed bars, got ${input.bars.length}.`);
  const last = input.bars[input.bars.length - 1] as Bar;
  if (input.bars.some((bar, i) => bar.closed === false || (i > 0 && bar.t <= input.bars[i - 1]!.t))) {
    throw new Error("Analysis needs closed bars in increasing timestamp order.");
  }
  const cutoff = last.t + input.tfMs;
  const align = (row: NonNullable<AnalyzeInput["htf"]>) => {
    const duration = (TF_MINUTES[row.timeframe] ?? Infinity) * 60_000;
    return { ...row, bars: row.bars.filter((bar) => bar.closed !== false && bar.t + duration <= cutoff) };
  };
  const ctx: ToolContext = {
    instrument: input.instrument,
    timeframe: input.timeframe,
    tfMs: input.tfMs,
    bars: input.bars,
    lastPrice: last.c,
    htf: input.htf && align(input.htf),
    mtf: input.mtf?.map(align),
    fetchers: input.fetchers ?? {},
    now: input.now ?? Date.now(),
  };
  const c: Computed = computeEngines(input.bars);
  const h: Computed | null = ctx.htf && ctx.htf.bars.length >= MIN_BARS ? computeEngines(ctx.htf.bars) : null;
  const [flow, deriv, macro] = await Promise.all([orderFlowTool(ctx, c), derivativesTool(ctx), macroTool(ctx)]);
  let tf: ToolResult;
  if (input.mtf) {
    tf = mtfTool(ctx).result;
    const chartMin = TF_MINUTES[input.timeframe] ?? 0;
    const higher = (tf.data as { rows: MtfRow[] }).rows.filter((r) => (TF_MINUTES[r.timeframe] ?? 0) > chartMin);
    if (higher.length > 0 && higher.every((r) => r.bias === "unavailable")) tf.unavailable.push({ id: "higher_timeframe", reason: "No higher timeframe had enough closed bars." });
  } else tf = higherTimeframeTool(ctx, c, h);
  const first: ToolResult[] = [snapshotTool(ctx, c), trendMomentumTool(ctx, c), marketStructureTool(ctx, c), keyLevelsTool(ctx, c), patternsTool(ctx, c), elliottTool(ctx, c), flow, deriv, macro, tf];
  const { result: plansResult, plans } = plansTool(ctx, c, first);
  const results = [...first, plansResult];
  const packet = buildPacket(ctx, c, h, results, plans, results.map((r) => r.tool));
  return { ctx, results, packet, hash: hashPacket(packet), atr: c.atr };
}

export function extractJson(text: string): unknown {
  let t = text.trim();
  const start = t.indexOf("```");
  if (start !== -1) {
    const end = t.indexOf("```", start + 3);
    if (end !== -1) t = t.slice(start + 3, end);
  }
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("no JSON object in the answer");
  return JSON.parse(t.slice(a, b + 1));
}

function check(text: string | null, packet: Packet, delivered?: ReadonlySet<string>): { issues: Issue[]; output: ModelOutput | null } {
  if (!text) return { issues: [{ code: "empty", detail: "The answer was empty." }], output: null };
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch (e) {
    return { issues: [{ code: "json", detail: `The answer is not valid JSON: ${(e as Error).message}.` }], output: null };
  }
  return validate(raw, packet, delivered);
}

const issueText = (issues: Issue[]): string => `Your answer was rejected. Fix every problem and answer again with the JSON object only.\n${issues.map((i) => `- ${i.code}: ${i.detail}`).join("\n")}`;

interface Accepted {
  output: ModelOutput;
  provider: ProviderRef;
  retried: boolean;
}

type Outcome = { ok: true; accepted: Accepted } | { ok: false; reason: string };

/** Packet mode: one call with the whole packet. One retry with the list of problems. */
async function packetMode(p: Packet, llm: LlmClient, attempts: Attempt[]): Promise<Outcome> {
  let messages = buildMessages(p);
  let lastIssues: Issue[] = [];
  for (let round = 0; round < 2; round++) {
    const r = await llm.complete({ messages });
    attempts.push(...r.attempts);
    if (!r.ok) return { ok: false, reason: `No provider answered (${r.code}).` };
    const { issues, output } = check(r.message.content, p);
    if (issues.length === 0 && output) return { ok: true, accepted: { output, provider: r.provider, retried: round > 0 } };
    lastIssues = issues;
    messages = [...messages, { role: "assistant", content: r.message.content ?? "" }, { role: "user", content: issueText(issues) }];
  }
  return { ok: false, reason: `The model's answer failed validation twice (${[...new Set(lastIssues.map((i) => i.code))].join(", ")}).` };
}

/** Tool-calling mode: the model asks for tools. Only used when the server allows a provider for it. */
async function toolsMode(p: Packet, results: ToolResult[], llm: LlmClient, attempts: Attempt[]): Promise<Outcome & { notAllowed?: boolean }> {
  const evidence: ToolResult = { tool: "evidence", version: "", facts: p.facts.filter((f) => f.tool === "evidence"), signals: [], unavailable: [] };
  const byTool = new Map<string, ToolResult>([...results, evidence].map((r) => [r.tool, r]));
  const delivered = new Set<string>();
  let messages = buildToolMessages(p);
  let retried = false;
  for (let round = 0; round < MAX_TOOL_ROUNDS + 2; round++) {
    const r = await llm.complete({ messages, tools: TOOL_DEFS });
    attempts.push(...r.attempts);
    if (!r.ok) return { ok: false, reason: `Tool calling was not used (${r.code}).`, notAllowed: r.code === "tools_not_allowed" };
    const calls = r.message.tool_calls ?? [];
    if (calls.length > 0 && round < MAX_TOOL_ROUNDS) {
      messages = [...messages, { role: "assistant", content: r.message.content ?? null, tool_calls: calls }];
      for (const call of calls) {
        const name = call.function.name as (typeof TOOL_NAMES)[number];
        const res = TOOL_NAMES.includes(name) ? byTool.get(TOOL_MAP[name]) : undefined;
        if (!res) {
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: `Unknown tool ${call.function.name}` }) });
          continue;
        }
        for (const f of res.facts) delivered.add(f.id);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({ tool: res.tool, facts: res.facts.map((f) => ({ id: f.id, label: f.label, value: f.display })), signals: res.signals.map((s) => ({ id: s.id, direction: s.dir, weight: s.weight, text: s.text, facts: s.facts })), unavailable: res.unavailable }),
        });
      }
      continue;
    }
    const { issues, output } = check(r.message.content, p, delivered);
    if (issues.length === 0 && output) return { ok: true, accepted: { output, provider: r.provider, retried } };
    if (retried) return { ok: false, reason: `The model's answer failed validation in tool-calling mode (${[...new Set(issues.map((i) => i.code))].join(", ")}).` };
    retried = true;
    messages = [...messages, { role: "assistant", content: r.message.content ?? "" }, { role: "user", content: issueText(issues) }];
  }
  return { ok: false, reason: "The model kept calling tools without answering." };
}

function assemble(
  input: AnalyzeInput,
  prep: Prepared,
  output: ModelOutput,
  source: Verdict["source"],
  provider: ProviderRef | null,
  attempts: Attempt[],
  fallbackReason: string | null,
  retried: boolean,
): Verdict {
  const p = prep.packet;
  const byId = new Map<string, Fact>(p.facts.map((f) => [f.id, f]));
  const plan = output.plan_id ? p.plans.find((x) => x.id === output.plan_id) : undefined;
  const pf = plan ? planFacts(plan, byId) : null;
  const render = (t: string): string => renderText(t, byId);
  const summary = render(output.summary);
  const reasons = output.reasons.map(render);
  const risks = output.risks.map(render);
  const withFact = (text: string, facts: string[]): string => {
    const f = facts.map((id) => byId.get(id)).find((x) => x && typeof x.value === "number");
    return f ? `${text} (${f.display})` : text;
  };
  const rows = ((prep.results.find((r) => r.tool === "mtf_confluence")?.data as { rows?: MtfRow[] } | undefined)?.rows ?? []).map((r) => ({
    timeframe: r.timeframe,
    bias: r.bias,
    balance: r.balance,
    signals: r.signals,
    chart: r.timeframe === p.instrument.timeframe,
    ...(r.reason ? { reason: r.reason } : {}),
  }));
  const chartMinutes = TF_MINUTES[input.timeframe] ?? 0;
  const higherRows = rows.filter(row => (TF_MINUTES[row.timeframe] ?? 0) > chartMinutes);
  const missingHigher = higherRows.length > 0 && higherRows.every(row => row.bias === "unavailable");
  const conf = confidenceOf(p, output.bias, input.requireHigherTimeframeForHighConfidence && missingHigher);
  const gate = input.strongGate ?? null;
  return {
    id: globalThis.crypto.randomUUID(),
    createdAt: input.now ?? Date.now(),
    symbol: p.instrument.symbol,
    venue: p.instrument.venue,
    timeframe: p.instrument.timeframe,
    asOf: p.asOf.t,
    source,
    provider,
    attempts,
    fallbackReason,
    bias: output.bias,
    confidence: conf.level,
    biasLabel: biasLabelOf(output.bias, conf.level, Boolean(gate?.open)),
    confidenceScore: conf.score,
    planWinProbability: null,
    probabilityModelVersion: null,
    probabilityHorizonBars: 48,
    probabilityReason: !["4h", "1d"].includes(input.timeframe) ? "Timeframe outside the prospective study."
      : plan?.side !== "long" ? "Requires an eligible long plan." : "Prospective probability study is paused.",
    confidenceFactors: conf.factors.map((f) => ({ text: withFact(f.text, f.facts), dir: f.dir })),
    confidenceCaps: conf.caps,
    strongGate: gate,
    timeframes: rows,
    scenarios: scenariosOf(p, output.bias).map((s) => ({ role: s.role, side: s.side, weight: s.weight, planValid: s.planValid, weightLabel: UNCALIBRATED, text: render(s.text), invalidation: render(s.invalidation) })),
    plan: plan && pf ? { side: plan.side, entry: pf.entry, entryZone: pf.entryZone, stop: pf.stop, invalidation: pf.invalidation, targets: pf.targets, rr: pf.rr, basis: plan.notes } : null,
    ew: ewSummaryOf(byId),
    changeMind: (output.change_my_mind ?? changeMindOf(p, output.bias, plan)).map(render),
    overlay: overlayOf(p, prep.results, plan),
    setup: setupOf(p, output.bias),
    pattern: patternOf(p),
    waveType: waveTypeOf(p),
    summary,
    reasons,
    risks,
    caveats: caveatsFor(p),
    flags: p.flags,
    unavailable: p.unavailable,
    enginesUsed: p.enginesUsed,
    evidence: p.evidence,
    packetHash: prep.hash,
    facts: p.facts,
    validation: { ok: true, issues: [], retried },
  };
}

/** The whole analysis: tools, packet, one model call (or none), validation, and the engine-only fallback. */
export async function analyze(input: AnalyzeInput, capturePacket?: (packet: Packet, prepared: Prepared) => void): Promise<Verdict> {
  const prep = await prepare(input);
  capturePacket?.(prep.packet, prep);
  const attempts: Attempt[] = [];
  const engine = (reason: string, retried = false): Verdict => {
    const out = engineOutput(prep.packet);
    // The engine-only text goes through the same validator. If it ever fails, that is a bug, so say so loudly.
    const chk = validate(out, prep.packet);
    if (chk.issues.length > 0) throw new Error(`engine-only verdict failed validation: ${JSON.stringify(chk.issues)}`);
    return assemble(input, prep, out, "engine", null, attempts, reason, retried);
  };
  if (!input.llm) return engine("No AI provider is configured.");
  let reason = "";
  if (input.toolCalling) {
    const t = await toolsMode(prep.packet, prep.results, input.llm, attempts);
    if (t.ok) return assemble(input, prep, t.accepted.output, "model", t.accepted.provider, attempts, null, t.accepted.retried);
    reason = t.reason;
  }
  const r = await packetMode(prep.packet, input.llm, attempts);
  if (r.ok) return assemble(input, prep, r.accepted.output, "model", r.accepted.provider, attempts, null, r.accepted.retried);
  return engine(reason ? `${reason} ${r.reason}` : r.reason, true);
}
