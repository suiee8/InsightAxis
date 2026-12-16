import { buildChatMessages, checkChatReply, CHAT_MAX_CHARS, CHAT_MAX_TURNS, PlaceholderStream, type ChatContext, type ChatIssue, type ChatTurn, type Fact } from "@insightaxis/agent";
import { SseParser, sseEncode } from "@/lib/sse";
import { internalApi } from "./analysis";
import { internalFetch, authHeaders } from "./token";

export interface ChatRequest {
  verdictId: string;
  messages: ChatTurn[];
}

/** Checks the browser's request. Returns the problem as text, or the request. */
export function parseChat(raw: unknown): ChatRequest | string {
  if (!raw || typeof raw !== "object") return "Send a JSON object.";
  const o = raw as Record<string, unknown>;
  if (typeof o.verdictId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(o.verdictId)) return "verdictId is not valid.";
  if (!Array.isArray(o.messages) || o.messages.length === 0 || o.messages.length > CHAT_MAX_TURNS) return `messages must hold 1 to ${CHAT_MAX_TURNS} turns.`;
  const out: ChatTurn[] = [];
  for (const m of o.messages) {
    const t = m as Record<string, unknown> | null;
    if (!t || (t.role !== "user" && t.role !== "assistant") || typeof t.content !== "string") return "Each message needs a role (user or assistant) and text.";
    if (t.content.length === 0 || t.content.length > CHAT_MAX_CHARS) return `Each message must be 1 to ${CHAT_MAX_CHARS} characters.`;
    out.push({ role: t.role, content: t.content });
  }
  if (out[out.length - 1]?.role !== "user") return "The last message must be from you.";
  return { verdictId: o.verdictId, messages: out };
}

interface SavedVerdict {
  symbol: string;
  venue: string;
  timeframe: string;
  biasLabel?: string;
  bias: string;
  summary: string;
  facts?: Fact[];
}

const enc = new TextEncoder();

/**
 * Streams a chat answer about a saved verdict. The model sees the verdict's facts and writes [[fact ids]]; the reader
 * gets the facts' own text. Events: meta (provider, model), delta (text), done (usage, issues) or error.
 */
export async function chatStream(req: ChatRequest, signal: AbortSignal, f: typeof fetch = fetch): Promise<Response> {
  const vr = await internalFetch(f, `${internalApi()}/api/v1/verdicts/${encodeURIComponent(req.verdictId)}`, { headers: authHeaders(), signal: AbortSignal.timeout(15_000), cache: "no-store" });
  if (vr.status === 404) return json(404, "That verdict is not saved. Run the analysis again.");
  if (!vr.ok) return json(502, `Could not read the verdict (HTTP ${vr.status}).`);
  const v = (await vr.json()) as SavedVerdict;
  if (!Array.isArray(v.facts) || v.facts.length === 0) return json(422, "This verdict has no facts to talk about.");
  const ctx: ChatContext = { symbol: v.symbol, venue: v.venue, timeframe: v.timeframe, biasLabel: v.biasLabel ?? v.bias, summary: v.summary, facts: v.facts };
  const messages = buildChatMessages(ctx, req.messages);

  let up: Response;
  try {
    up = await internalFetch(f, `${internalApi()}/api/v1/ai/stream`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ messages, task: "chat" }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
    });
  } catch {
    return json(502, "The API could not be reached.");
  }
  if (!up.ok || !up.body) {
    const d = (await up.json().catch(() => ({}))) as { detail?: unknown };
    return json(up.status === 413 || up.status === 422 ? up.status : 502, typeof d.detail === "string" ? d.detail : `The API refused the request (HTTP ${up.status}).`);
  }

  const byId = new Map(v.facts.map((x) => [x.id, x]));
  const ph = new PlaceholderStream(byId);
  const userTexts = req.messages.filter((m) => m.role === "user").map((m) => m.content);
  const reader = up.body.getReader();
  const dec = new TextDecoder();
  const parser = new SseParser();
  let raw = "";

  const out = new ReadableStream<Uint8Array>({
    async start(ctl) {
      const send = (event: string, data: unknown): void => ctl.enqueue(enc.encode(sseEncode(event, data)));
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const ev of parser.push(dec.decode(value, { stream: true }))) {
            const d = JSON.parse(ev.data) as Record<string, unknown>;
            if (ev.event === "delta") {
              raw += String(d.text ?? "");
              const text = ph.push(String(d.text ?? ""));
              if (text) send("delta", { text });
            } else if (ev.event === "meta") {
              send("meta", { provider: d.provider, attempts: d.attempts });
            } else if (ev.event === "done") {
              const tail = ph.flush();
              if (tail) send("delta", { text: tail });
              const issues: ChatIssue[] = checkChatReply(raw, v.facts as Fact[], userTexts);
              send("done", { usage: d.usage, issues });
            } else if (ev.event === "error") {
              const tail = ph.flush();
              if (tail) send("delta", { text: tail });
              send("error", { code: d.code, error: d.error });
            }
          }
        }
      } catch (e) {
        send("error", { code: "relay", error: e instanceof Error && e.name === "AbortError" ? "Stopped." : "The stream was interrupted." });
      } finally {
        ctl.close();
      }
    },
    cancel() {
      void reader.cancel();
    },
  });
  return new Response(out, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}

function json(status: number, detail: string): Response {
  return new Response(JSON.stringify({ detail }), { status, headers: { "content-type": "application/json" } });
}