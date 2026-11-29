export function LiveOff({ label }: { label: string }) {
  return <p className="ai-sub" role="status">{label} disabled. Add this exchange to <code>IA_VENUES</code> and restart the API. For Binance, set <code>IA_VENUES=binance</code>.</p>;
}

