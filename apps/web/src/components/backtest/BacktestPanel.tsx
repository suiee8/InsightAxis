"use client";

import { EdgeStatusLabel, type EdgeStatus } from "@/components/EdgeStatus";
import { useEffect, useState } from "react";
import { RunProvenance, type Provenance } from "./RunProvenance";
import { RiskEstimate, type RiskSimulation } from "./RiskEstimate";
import { useDashboard } from "@/lib/dashboard-store";

interface Strategy {
  id: string;
  name: string;
  edge_status?: EdgeStatus;
  doc: string;
  params: Record<string, { default: number; min: number; max: number }>;
}

interface Metrics {
  bars: number;
  total_return: number;
  max_drawdown: number;
  sharpe: number;
  trades: number;
  win_rate: number | null;
  profit_factor: number | null;
  profit_factor_reason?: string | null;
  avg_trade: number | null;
  exposure: number;
  buy_hold: number | null;
}

interface Fold {
  train: [number, number];
  test: [number, number];
  params: Record<string, number>;
  train_score: number | null;
  selected: boolean;
  test_metrics: Metrics;
}

interface Result {
  mode: "single" | "walk_forward";
  id?: string;
  provenance?: Provenance;
  edge_status?: EdgeStatus;
  metrics?: Metrics;
  risk_simulation?: RiskSimulation;
  oos?: Metrics;
  folds?: Fold[];
  fold_times?: { train: [number, number]; test: [number, number] }[];
  equity: { t: number; v: number }[];
  buy_hold: { t: number; v: number }[];
  trades?: { entry_t: number; exit_t: number; side: number; ret: number }[];
  data: { bars: number; first_t: number; last_t: number; delayed: boolean };
  costs: { fee_bps_per_side: number; slippage_bps_per_side: number; execution: string };
}

const TFS = ["4h", "1d"];
const pct = (x: number | null | undefined, d = 1): string => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const day = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "short", timeStyle: "short" });

/** Equity of the strategy and of buying and holding, as one accessible SVG. */
function Chart({ a, b }: { a: { t: number; v: number }[]; b: { t: number; v: number }[] }) {
  const W = 760;
  const H = 260;
  const all = [...a, ...b].map((p) => p.v);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const t0 = a[0]?.t ?? 0;
  const t1 = a[a.length - 1]?.t ?? 1;
  const x = (t: number): number => 36 + ((t - t0) / Math.max(1, t1 - t0)) * (W - 48);
  const y = (v: number): number => 12 + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (H - 36);
  const line = (p: { t: number; v: number }[]): string => p.map((q, i) => `${i ? "L" : "M"}${x(q.t).toFixed(1)},${y(q.v).toFixed(1)}`).join(" ");
  return (
    <svg className="bt-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="bt-title bt-desc">
      <title id="bt-title">Equity curve</title>
      <desc id="bt-desc">
        Strategy equity ends at {a[a.length - 1]?.v.toFixed(3)} times its start. Buying and holding ends at {b[b.length - 1]?.v.toFixed(3)}.
      </desc>
      {[lo, (lo + hi) / 2, hi].map((v) => (
        <g key={v}>
          <line x1={36} x2={W - 12} y1={y(v)} y2={y(v)} className="bt-grid" />
          <text x={32} y={y(v) + 4} textAnchor="end" className="bt-axis">
            {v.toFixed(2)}
          </text>
        </g>
      ))}
      <path d={line(b)} className="bt-hold" fill="none" />
      <path d={line(a)} className="bt-strat" fill="none" />
      <text x={36} y={H - 4} className="bt-axis">
        {day(t0)}
      </text>
      <text x={W - 12} y={H - 4} textAnchor="end" className="bt-axis">
        {day(t1)}
      </text>
    </svg>
  );
}

function MetricList({ m, title }: { m: Metrics; title: string }) {
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <dl className="bt-metrics">
        <dt>Total return</dt>
        <dd>{pct(m.total_return)}</dd>
        <dt>Buy and hold, same bars</dt>
        <dd>{pct(m.buy_hold)}</dd>
        <dt>Max drawdown</dt>
        <dd>{pct(m.max_drawdown)}</dd>
        <dt>Sharpe (annualised)</dt>
        <dd>{m.sharpe.toFixed(2)}</dd>
        <dt>Trades</dt>
        <dd>{m.trades}</dd>
        <dt>Win rate</dt>
        <dd>{pct(m.win_rate, 0)}</dd>
        <dt>Profit factor</dt>
        <dd>{m.profit_factor === null ? (m.profit_factor_reason ?? "n/a") : Number.isFinite(m.profit_factor) ? m.profit_factor.toFixed(2) : "no losing trades"}</dd>
        <dt>Time in the market</dt>
        <dd>{pct(m.exposure, 0)}</dd>
      </dl>
    </section>
  );
}

export function BacktestPanel() {
  const sel = useDashboard((s) => s.selected);
  const dtf = useDashboard((s) => s.tf);
  const [list, setList] = useState<Strategy[]>([]);
  const [sid, setSid] = useState("ema_cross");
  const [tf, setTf] = useState<string>(TFS.includes(dtf) ? dtf : "4h");
  const [bars, setBars] = useState("400");
  const [fee, setFee] = useState("10");
  const [slip, setSlip] = useState("2");
  const [short, setShort] = useState(false);
  const [wf, setWf] = useState(true);
  const [train, setTrain] = useState("240");
  const [test, setTest] = useState("80");
  const [score, setScore] = useState("sharpe");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [grid, setGrid] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [strategyRetry, setStrategyRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/backtest/strategies", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const { strategies } = await response.json() as { strategies?: Strategy[] };
        if (!Array.isArray(strategies)) throw new Error("Invalid strategy list");
        setList(strategies);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof TypeError ? "The backtest service is unreachable. Retry loading the strategy list." : "The strategy list is unavailable.");
        }
      });
    return () => controller.abort();
  }, [strategyRetry]);

  const s = list.find((x) => x.id === sid);
  const val = (k: string): string => vals[`${sid}.${k}`] ?? String(s?.params[k]?.default ?? "");
  const gridOf = (k: string): string => grid[`${sid}.${k}`] ?? (s ? [s.params[k]?.default].join(", ") : "");

  const run = async (): Promise<void> => {
    if (!s) return;
    setBusy(true);
    setError(null);
    setRes(null);
    try {
      const params = Object.fromEntries(Object.keys(s.params).map((k) => [k, Number(val(k))]));
      const body: Record<string, unknown> = {
        venue: sel.venue,
        symbol: sel.symbol,
        timeframe: tf,
        bars: Number(bars),
        strategy: sid,
        params,
        allow_short: short,
        fee_bps: Number(fee),
        slippage_bps: Number(slip),
      };
      if (wf) {
        body.walk_forward = {
          train: Number(train),
          test: Number(test),
          score,
          grid: Object.fromEntries(Object.keys(s.params).map((k) => [k, gridOf(k).split(/[,\s]+/).filter(Boolean).map(Number)])),
        };
      }
      const r = await fetch("/api/v1/backtest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = (await r.json()) as Result & { detail?: unknown };
      if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : Array.isArray(j.detail) ? "Check the numbers in the form." : `HTTP ${r.status}`);
      setRes(j);
    } catch (e) {
      setError(e instanceof TypeError ? "The backtest service did not respond. Verify the archive coverage before running again." : e instanceof Error ? e.message : "The backtest failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai">
      <form
        className="ai-form bt-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          <span>Strategy</span>
          <select value={sid} onChange={(e) => setSid(e.target.value)}>
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} Â· {x.edge_status ?? "Unvalidated"}
              </option>
            ))}
          </select>
          {s ? <small>{s.doc}</small> : null}
        </label>
        <label>
          <span>Timeframe</span>
          <select value={tf} onChange={(e) => setTf(e.target.value)}>
            {TFS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Verified archive bars (200â€“400)</span>
          <input type="number" min={200} max={400} value={bars} onChange={(e) => setBars(e.target.value)} />
        </label>
        <label>
          <span>Fee per side (basis points)</span>
          <input value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" />
        </label>
        <label>
          <span>Slippage per side (basis points)</span>
          <input value={slip} onChange={(e) => setSlip(e.target.value)} inputMode="decimal" />
        </label>
        <label className="ai-check">
          <input type="checkbox" checked={short} onChange={(e) => setShort(e.target.checked)} />
          Allow short positions
        </label>
        {s
          ? Object.entries(s.params).map(([k, p]) => (
              <label key={k}>
                <span>{k.replace(/_/g, " ")}</span>
                {wf ? (
                  <input value={gridOf(k)} onChange={(e) => setGrid({ ...grid, [`${sid}.${k}`]: e.target.value })} aria-label={`${k} values to try`} />
                ) : (
                  <input value={val(k)} onChange={(e) => setVals({ ...vals, [`${sid}.${k}`]: e.target.value })} inputMode="decimal" />
                )}
                <small>
                  {wf ? "Values to try, separated by commas. " : ""}Allowed {p.min} to {p.max}.
                </small>
              </label>
            ))
          : null}
        <label className="ai-check">
          <input type="checkbox" checked={wf} onChange={(e) => setWf(e.target.checked)} />
          Walk-forward optimization
        </label>
        {wf ? (
          <>
            <label>
              <span>Train bars</span>
              <input value={train} onChange={(e) => setTrain(e.target.value)} inputMode="numeric" />
            </label>
            <label>
              <span>Test bars</span>
              <input value={test} onChange={(e) => setTest(e.target.value)} inputMode="numeric" />
            </label>
            <label>
              <span>Pick the best settings by</span>
              <select value={score} onChange={(e) => setScore(e.target.value)}>
                <option value="sharpe">Sharpe</option>
                <option value="total_return">total return</option>
                <option value="profit_factor">profit factor</option>
              </select>
            </label>
          </>
        ) : null}
        <div className="ai-actions">
          <button type="submit" className="ai-btn" data-primary disabled={busy || !s}>
            {busy ? "Runningâ€¦" : "Run backtest"}
          </button>
        </div>
      </form>
      {error ? (
        <p className="vd-error" role="alert">
          {error} {!list.length && <button type="button" className="ai-btn" onClick={()=>{setError(null);setStrategyRetry(v=>v+1);}}>Retry strategy list</button>}
        </p>
      ) : null}
      {res ? (
        <div className="bt-out" aria-live="polite">
          <div className="bt-summary-strip">
            <span>{res.data.bars} bars ({day(res.data.first_t)} â€“ {day(res.data.last_t)})</span>
            <span>Fees: {res.costs.fee_bps_per_side} bp Â· Slip: {res.costs.slippage_bps_per_side} bp</span>
            {res.mode === "walk_forward" ? <span className="badge" data-state="live">Out of sample</span> : null}
          </div>
          <Chart a={res.equity} b={res.buy_hold} />
          <p className="bt-legend">
            <span className="bt-key bt-strat-key" /> strategy <span className="bt-key bt-hold-key" /> buy and hold
          </p>
          <EdgeStatusLabel status={res.edge_status} />
          <MetricList m={(res.mode === "single" ? res.metrics : res.oos) as Metrics} title={res.mode === "single" ? "Result" : "Out-of-sample result"} />
          <RiskEstimate estimate={res.risk_simulation} />
          <RunProvenance run={res.id} data={res.provenance} />
          {res.folds ? (
            <section aria-label="Folds">
              <h3>Folds</h3>
              <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Walk-forward folds">
                <table className="ai-table">
                  <thead>
                    <tr>
                      <th scope="col">Train</th>
                      <th scope="col">Test</th>
                      <th scope="col">Settings chosen on train</th>
                      <th scope="col">Test return</th>
                      <th scope="col">Trades</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.folds.map((f, i) => (
                      <tr key={i}>
                        <td>{res.fold_times ? `${day(res.fold_times[i]?.train[0] ?? 0)} to ${day(res.fold_times[i]?.train[1] ?? 0)}` : `${f.train[0]} to ${f.train[1]}`}</td>
                        <td>{res.fold_times ? `${day(res.fold_times[i]?.test[0] ?? 0)} to ${day(res.fold_times[i]?.test[1] ?? 0)}` : `${f.test[0]} to ${f.test[1]}`}</td>
                        <td>{f.selected ? Object.entries(f.params).map(([k, v]) => `${k} ${v}`).join(", ") : "none qualified (under 5 trades), first combination used"}</td>
                        <td>{pct(f.test_metrics.total_return)}</td>
                        <td>{f.test_metrics.trades}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
          {res.trades && res.trades.length ? (
            <section aria-label="Trades">
              <h3>Latest trades</h3>
              <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Latest trades">
                <table className="ai-table">
                  <thead>
                    <tr>
                      <th scope="col">Side</th>
                      <th scope="col">In</th>
                      <th scope="col">Out</th>
                      <th scope="col">Return after costs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.trades.slice(-15).map((t, i) => (
                      <tr key={i}>
                        <td>{t.side === 1 ? "long" : "short"}</td>
                        <td>{day(t.entry_t)}</td>
                        <td>{day(t.exit_t)}</td>
                        <td>{pct(t.ret, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
