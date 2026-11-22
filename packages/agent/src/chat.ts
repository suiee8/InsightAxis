import { NOT_ADVICE } from "./render";
import type { ChatMessage } from "./prompt";
import type { Fact } from "./types";
import { bareNumber, PLACEHOLDER } from "./validator";

/**
 * Chat about one verdict. The model never types a number: it names a fact in double square brackets and the server
 * writes the fact's own display text in its place, while the reply streams. When the reply is complete it is checked
 * the same way a verdict is (no bare numbers, no unknown facts, no probability wording) and any problem is reported to
 * the reader next to the answer. A streamed answer cannot be withheld, so the check labels it rather than blocks it.
 */
export const CHAT_MAX_TURNS = 12;
export const CHAT_MAX_CHARS = 2000;
export const CHAT_MAX_FACTS = 400;

export const CHAT_SYSTEM = `You answer a trader's questions about ONE technical-analysis verdict that software has already measured. You do not measure, calculate or recall anything.

Rules:
1. Every number comes from the FACTS list below. To use one, write its id in double square brackets, for example [[plan.long.stop]]. The reader sees the fact's own text there. Never type a price, percentage, score or count yourself, and never do arithmetic on facts.
2. If the facts do not answer the question, say so plainly. Do not guess and do not use outside knowledge of this market.
3. Confidence and scenario weights are relative weights of the evidence and are uncalibrated. Elliott Wave scores are relative scores of fit. Never call any of them a probability, and do not use the words probability, odds or chance for them.
4. This is information, not investment advice. Do not tell the reader to buy or sell. You may explain what the verdict says and what would change it.
5. Be brief: a few sentences.`;

export interface ChatContext {
  symbol: string;
  venue: string;
  timeframe: string;
  biasLabel: string;
  summary: string;
  facts: readonly Fact[];
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** Messages for the model: the rules, the verdict and its facts, then the conversation (newest turns kept). */
export function buildChatMessages(ctx: ChatContext, history: readonly ChatTurn[]): ChatMessage[] {
  const facts = ctx.facts.slice(0, CHAT_MAX_FACTS).map((f) => `[[${f.id}]] ${f.label}: ${f.display}`);
  const system = `${CHAT_SYSTEM}

VERDICT: ${ctx.symbol} on ${ctx.venue}, ${ctx.timeframe} chart. Bias: ${ctx.biasLabel}.
${ctx.summary}

FACTS:
${facts.join("\n")}`;
  const turns = history.slice(-CHAT_MAX_TURNS).map((t) => ({ role: t.role, content: t.content.slice(0, CHAT_MAX_CHARS) }));
  return [{ role: "system", content: system }, ...turns] as ChatMessage[];
}

/** What a reader sees where the model named a fact it was not given. */
export const UNKNOWN_FACT = "(not in the analysis)";

function render(text: string, byId: ReadonlyMap<string, Fact>): string {
  return text.replace(PLACEHOLDER, (_m, id: string) => byId.get(id)?.display ?? UNKNOWN_FACT);
}

/**
 * Turns streamed text into reader text. A placeholder may arrive in pieces ("[[plan.lo" then "ng.stop]]"), so text from
 * an unfinished "[[" on is held back until it closes (or until it is clearly not a placeholder).
 */
export class PlaceholderStream {
  private buf = "";
  constructor(private readonly byId: ReadonlyMap<string, Fact>) {}

  push(chunk: string): string {
    this.buf += chunk;
    const open = this.buf.lastIndexOf("[[");
    let keep = -1;
    if (open !== -1 && this.buf.indexOf("]]", open) === -1 && this.buf.length - open <= 80) keep = open;
    else if (this.buf.endsWith("[")) keep = this.buf.length - 1;
    const ready = keep === -1 ? this.buf : this.buf.slice(0, keep);
    this.buf = keep === -1 ? "" : this.buf.slice(keep);
    return render(ready, this.byId);
  }

  /** The held-back tail, once the stream has ended. An unfinished placeholder is shown as the model wrote it. */
  flush(): string {
    const rest = this.buf;
    this.buf = "";
    return render(rest, this.byId);
  }
}

export interface ChatIssue {
  code: "bare_number" | "unknown_fact" | "probability";
  detail: string;
}

/**
 * Checks a complete reply. Numbers the reader typed themselves are allowed back (a model may repeat "if price hits
 * 100000"); anything else numeric must have come through a placeholder.
 */
export function checkChatReply(raw: string, facts: readonly Fact[], userTexts: readonly string[] = []): ChatIssue[] {
  const issues: ChatIssue[] = [];
  const known = new Set(facts.map((f) => f.id));
  const unknown = [...raw.matchAll(PLACEHOLDER)].map((m) => m[1] as string).filter((id) => !known.has(id));
  if (unknown.length) issues.push({ code: "unknown_fact", detail: `Named facts that were not provided: ${[...new Set(unknown)].join(", ")}.` });
  let rest = raw;
  const typed = userTexts.join(" ").match(/[+-]?\$?\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  for (const t of [...new Set(typed)].sort((a, b) => b.length - a.length)) rest = rest.split(t).join(" ");
  const n = bareNumber(rest, facts.map((f) => f.label));
  if (n) issues.push({ code: "bare_number", detail: `A number ("${n}") was written by the model, not taken from the analysis.` });
  if (/\b(probab\w*|odds|chances?)\b/i.test(raw)) issues.push({ code: "probability", detail: "The reply uses probability wording; scores here are relative weights, not probabilities." });
  return issues;
}

export const CHAT_NOTE = NOT_ADVICE;
