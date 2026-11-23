"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SseParser } from "@/lib/sse";

interface Issue {
  code: string;
  detail: string;
}

interface Turn {
  role: "user" | "assistant";
  content: string;
  issues?: Issue[];
  provider?: string;
  error?: string;
}

/**
 * Ask about the verdict on screen. The model sees this verdict's facts and the conversation, writes fact ids in
 * place of numbers, and the server writes the facts' own text while the answer streams. A finished answer is checked
 * for numbers the model typed, facts it was not given and probability wording.
 */
export function AskPanel({ verdictId }: { verdictId: string }) {
  const [open, setOpen] = useState(false);
  const [chatReady, setChatReady] = useState<boolean | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);

  // A different verdict is a different conversation.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the verdict changes
    setTurns([]);
    return () => abort.current?.abort();
  }, [verdictId]);

  useEffect(() => {
    if (!open || chatReady !== null) return;
    void fetch("/api/ai/status")
      .then((r) => r.json())
      .then((s: { chains?: { chat?: unknown[] } }) => setChatReady((s.chains?.chat?.length ?? 0) > 0))
      .catch(() => setChatReady(false));
  }, [open, chatReady]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns]);

  const patchLast = (f: (t: Turn) => Turn): void => setTurns((cur) => cur.map((t, i) => (i === cur.length - 1 ? f(t) : t)));

  const send = async (): Promise<void> => {
    const q = input.trim();
    if (!q || busy) return;
    const question: Turn = { role: "user", content: q };
    const history = [...turns.filter((t) => t.role === "user" || (t.issues?.length === 0 && t.content && !t.error)), question];
    setTurns([...turns, question, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);
    const ac = new AbortController();
    abort.current = ac;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ verdictId, messages: history.slice(-12).map((t) => ({ role: t.role, content: t.content })) }),
        signal: ac.signal,
      });
      if (!res.ok || !res.body) {
        const d = (await res.json().catch(() => ({}))) as { detail?: string };
        patchLast((t) => ({ ...t, error: d.detail ?? `The chat failed (HTTP ${res.status}).` }));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      const p = new SseParser();
      let terminal = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const ev of p.push(dec.decode(value, { stream: true }))) {
          if (terminal) break;
          const d = JSON.parse(ev.data) as Record<string, unknown>;
          if (ev.event === "meta") {
            const pr = d.provider as { label?: string; model?: string } | undefined;
            patchLast((t) => ({ ...t, provider: pr ? `${pr.label} · ${pr.model}` : undefined }));
          } else if (ev.event === "delta") patchLast((t) => ({ ...t, content: t.content + String(d.text ?? "") }));
          else if (ev.event === "done") {
            const issues = (d.issues as Issue[] | undefined) ?? [];
            terminal = true;
            patchLast((t) => ({ ...t, issues, content: issues.length ? "" : t.content }));
          } else if (ev.event === "error") {
            terminal = true;
            patchLast((t) => ({ ...t, error: String(d.error ?? "The answer failed.") }));
          }
        }
      }
      if (!terminal) patchLast((t) => ({ ...t, error: "The stream ended before the answer could be checked." }));
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) patchLast((t) => ({ ...t, error: "The connection was interrupted." }));
      else patchLast((t) => ({ ...t, error: t.content ? "Stopped." : "Stopped before any text arrived." }));
    } finally {
      setBusy(false);
      abort.current = null;
    }
  };

  return (
    <details className="vd-ask" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} data-testid="ask">
      <summary>Ask about this verdict</summary>
      {chatReady === false ? (
        <p className="vd-small">
          No AI provider is set up for chat. Add one in <Link href="/settings/ai">Settings &gt; AI models</Link>.
        </p>
      ) : (
        <>
          <p className="vd-small">
            Sends this verdict&rsquo;s facts and your messages to your chat provider. Each answer is checked against the analysis after streaming. Information only, not investment advice.
          </p>
          <div className="vd-ask-log" ref={scroller} role="log" tabIndex={0} aria-live="polite" aria-label="Conversation (scrolls when long)">
            {turns.map((t, i) => (
              <div key={i} className="vd-ask-turn" data-role={t.role}>
                <strong>{t.role === "user" ? "You" : "Analyst"}</strong>
                {t.role === "assistant" && t.issues === undefined && (!t.error || t.content) ? (
                  <small className="vd-small" data-testid="ask-unchecked">Unchecked answer</small>
                ) : null}
                {t.content || (!t.issues && busy && i === turns.length - 1 && !t.error) ? (
                  <p data-testid={t.role === "assistant" ? "ask-answer" : undefined}>{t.content || "…"}</p>
                ) : null}
                {t.provider ? <small className="vd-small">{t.provider}</small> : null}
                {t.error ? (
                  <p className="vd-error" role="alert">
                    {t.error}
                  </p>
                ) : null}
                {t.issues?.length ? (
                  <p className="vd-flag" role="alert" data-testid="ask-issues">
                    <strong>Answer removed after validation failed.</strong> {t.issues.map((x) => x.detail).join(" ")}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
          <form
            className="vd-ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <label>
              <span className="sr-only">Your question</span>
              <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={2} maxLength={2000} placeholder="Why is the stop there? What would change the bias?" disabled={chatReady === null} />
            </label>
            <div className="ai-actions">
              <button type="submit" className="ai-btn" data-primary disabled={busy || !input.trim() || chatReady !== true}>
                {busy ? "Answering…" : "Ask"}
              </button>
              {busy ? (
                <button type="button" className="ai-btn" onClick={() => abort.current?.abort()}>
                  Stop
                </button>
              ) : null}
            </div>
          </form>
        </>
      )}
    </details>
  );
}
