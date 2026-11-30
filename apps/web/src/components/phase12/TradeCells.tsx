export function outsideEvidenceBase(interval: string): boolean {
  return /^\d+m$/.test(interval) || /^[1-3]h$/.test(interval);
}

export function MarketCell({ symbol, interval, venue }: { symbol: string; interval: string; venue: string }) {
  return (
    <div className="phase12-cell">
      <strong>{symbol}</strong>
      <span className="phase12-cell-line">{interval.toLowerCase()}</span>
      <span className="phase12-cell-line">{venue.charAt(0).toUpperCase() + venue.slice(1)}</span>
      {outsideEvidenceBase(interval) ? <small>Not covered by the evidence base</small> : null}
    </div>
  );
}

export function SignalCell({ bias, confidence, source }: { bias: string | null; confidence: string | null; source: string }) {
  return (
    <div className="phase12-cell">
      <span className="inline-bias" data-bias={bias ?? undefined}>{bias?.replaceAll("_", " ") ?? "Unrecorded"}</span>
      <span className="phase12-cell-line">{confidence ? `${confidence} confidence` : "Confidence unrecorded"}</span>
      <span className="phase12-cell-line">{source}</span>
    </div>
  );
}

export function planCostR(entry: number | null, stop: number | null, exit: number | null): number | null {
  if (entry == null || stop == null || exit == null || entry === stop) return null;
  return (entry + exit) * 12 / 10_000 / Math.abs(entry - stop);
}

export function CostLabel({ cost, estimated = false }: { cost?: number | null; estimated?: boolean }) {
  return cost == null ? <span>Cost unrecorded</span> : (
    <span>{cost.toFixed(3)} R{estimated ? " estimated" : ""}{cost > 0.5 ? " · Cost-dominated" : ""}</span>
  );
}
