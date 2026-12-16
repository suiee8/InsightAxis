import { edgeStatus, PAPER_ONLY, type EdgeStatus } from "@/components/EdgeStatus";
import { useEffect, useState } from "react";

const STORAGE_KEY = "ia.risk.v1";
const DEFAULT_RISK = { account: "", pct: "0.5" };

export function savedRisk() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as { account?: string; pct?: string };
    const pct = Number(saved.pct);
    return {
      account: typeof saved.account === "string" ? saved.account : "",
      pct: typeof saved.pct === "string" && pct > 0 && pct <= 1 ? saved.pct : DEFAULT_RISK.pct,
    };
  } catch {
    return DEFAULT_RISK;
  }
}

interface Assessment {
  available?: boolean;
  reason?: string;
  detail?: string;
  entry?: number;
  notional_fraction?: number;
  stop_risk?: number;
  constraint?: string;
}

export function PositionRisk({ verdictId, money, status }: { verdictId: string; money: (value: number) => string; status?: EdgeStatus | undefined }) {
  const [risk, setRisk] = useState(() => (typeof window === "undefined" ? DEFAULT_RISK : savedRisk()));
  const [result, setResult] = useState<{ key: string; data: Assessment } | null>(null);
  const account = Number(risk.account);
  const pct = Number(risk.pct);
  const valid = Number.isFinite(account) && account > 0 && pct > 0 && pct <= 1;
  const key = `${verdictId}:${pct}`;

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/ledger/${encodeURIComponent(verdictId)}/risk`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ risk_pct: pct }),
        signal: controller.signal,
      })
        .then(async (res) => (await res.json()) as Assessment)
        .then((data) => setResult({ key, data }))
        .catch(() => {
          if (!controller.signal.aborted) setResult({ key, data: { reason: "Paper risk could not be calculated." } });
        });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, pct, valid, verdictId]);

  const save = (next: typeof risk) => {
    setRisk(next);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Session-only settings when storage is unavailable.
    }
  };
  const data = result?.key === key ? result.data : null;
  let message = "Enter equity and a risk per trade above 0% and at most 1%.";
  if (valid) {
    message = data?.reason ?? (typeof data?.detail === "string" ? data.detail : "Calculating paper riskâ€¦");
    if (data?.available && data.entry && data.notional_fraction !== undefined && data.stop_risk !== undefined) {
      const notional = account * data.notional_fraction;
      const units = (notional / data.entry).toLocaleString("en-US", { maximumSignificantDigits: 6 });
      message = `${units} units, ${money(notional)} notional, ${money(account * data.stop_risk)} estimated loss at the stop after costs. ${data.constraint} sets the size.`;
    }
  }

  return (
    <div className="vd-risk" role="group" aria-labelledby="vd-risk-title">
      <h4 id="vd-risk-title">Position size</h4>
      {edgeStatus(status) === "Unvalidated" ? <p><strong>{PAPER_ONLY}</strong></p> : null}
      <label>
        <span>Equity</span>
        <input inputMode="decimal" value={risk.account} onChange={(e) => save({ ...risk, account: e.target.value })} placeholder="e.g. 10000" />
      </label>
      <label>
        <span>Risk per trade %</span>
        <input type="number" min="0" max="1" step="any" value={risk.pct} onChange={(e) => save({ ...risk, pct: e.target.value })} />
      </label>
      <p className="vd-small" aria-live="polite">{message}</p>
      <p className="vd-small">Equity stays in this browser. Paper limits use 10% annual volatility, 2% daily loss, 4% weekly loss, 3% portfolio heat and 0.75 absolute correlation.</p>
    </div>
  );
}
