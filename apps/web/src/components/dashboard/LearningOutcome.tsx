"use client";

import { useEffect, useState } from "react";

interface LearningRecord {
  thesis: {
    closed_at: number; age_ms: number; price: number; price_vs_entry_r: number; distance_to_stop_r: number;
    distance_to_target_r: number[]; invalidation: string | null; initial_regime: string | null; regime: string | null;
    higher_timeframe: string | null; initial_higher_regime: string | null; higher_regime: string | null;
  } | null;
  outcome: {
    exit_reason: string; gross_r: number; net_r: number; bars_held: number; mae_r: number; mfe_r: number;
    data_quality: string;
  } | null;
  review: {
    label: string; attribution: { ex_ante: string[]; ex_post: string[] } | null;
    variants: Record<string, { net_r?: number; status?: string }>;
  } | null;
}

const label = (value: string) => value.replaceAll("_", " ");
const r = (value: number) => `${value.toFixed(2)}R`;
const regime = (before: string | null, current: string | null) =>
  before && current ? before === current ? current : `${before} → ${current}` : "Unavailable";

export function LearningOutcome({ id, timeframe, money, poll = true }: { id: string; timeframe: string; money: (n: number) => string; poll?: boolean }) {
  const [record, setRecord] = useState<LearningRecord | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      let terminal = false;
      try {
        const response = await fetch(`/api/v1/learning/verdicts/${encodeURIComponent(id)}?summary=true`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (response.ok) {
          const body = await response.json() as LearningRecord;
          if (controller.signal.aborted) return;
          setRecord(body);
          setUnavailable(false);
          terminal = Boolean(body.outcome && body.review);
        } else if (!controller.signal.aborted) setUnavailable(true);
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      } finally {
        if (poll && !terminal && !controller.signal.aborted) timer = setTimeout(() => void refresh(), 60_000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, poll]);

  const observed = record?.outcome;
  const thesis = record?.thesis;
  const review = record?.review;
  if (observed) return (
    <section className="vd-note" aria-label="What happened">
      <h3>What happened</h3>
      <p>{label(observed.exit_reason)} · {r(observed.net_r)} after modeled costs · {observed.bars_held} bars</p>
      <p>Gross {r(observed.gross_r)} · Maximum adverse excursion {r(observed.mae_r)} · Maximum favorable excursion {r(observed.mfe_r)}</p>
      {observed.data_quality === "ambiguous_exit_bar" && <p>The exit candle touched both levels. The resolver counted the stop first.</p>}
      {review ? <details>
        <summary>{review.label}</summary>
        {review.attribution?.ex_ante.length ? <p>Before the trade · {review.attribution.ex_ante.map(label).join(", ")}</p> : null}
        {review.attribution?.ex_post.length ? <p>After the trade · {review.attribution.ex_post.map(label).join(", ")}</p> : null}
        <ul>{Object.entries(review.variants).map(([name, value]) => <li key={name}>{label(name)} · {value.net_r === undefined ? label(value.status ?? "unavailable") : r(value.net_r)}</li>)}</ul>
      </details> : <p>Counterfactuals appear after the full 48-bar observation window is available.</p>}
    </section>
  );
  return (
    <section className="vd-note" aria-label="Thesis tracker">
      <h3>Thesis tracker</h3>
      {thesis ? <>
        <p>Latest closed {timeframe} candle at {new Date(thesis.closed_at).toLocaleString()} · {money(thesis.price)} · {r(thesis.price_vs_entry_r)} versus entry</p>
        <p>Stop distance {r(thesis.distance_to_stop_r)} · Target distances {thesis.distance_to_target_r.map(r).join(", ")} · Invalidation {thesis.invalidation ?? "unavailable"}</p>
        <p>Chart regime {regime(thesis.initial_regime, thesis.regime)} · {thesis.higher_timeframe ?? "Higher timeframe"} regime {regime(thesis.initial_higher_regime, thesis.higher_regime)} · {Math.floor(thesis.age_ms / 60_000)} min since analysis at that close</p>
      </> : <p>{unavailable ? "The thesis tracker is temporarily unavailable." : "Waiting for the first eligible candle to close."}</p>}
    </section>
  );
}
