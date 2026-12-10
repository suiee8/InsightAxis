import { timeLabel, type Provenance as Receipt } from "@/lib/phase12";

export function Provenance({ receipt, compact = false }: { receipt: Receipt; compact?: boolean }) {
  return (
    <div className={compact ? "phase12-provenance phase12-provenance-compact" : "phase12-provenance"}>
      <span className="badge" data-state="planned">{receipt.source === "Live paper" ? "Forward paper" : receipt.source}</span>
      <span>n = {receipt.n == null ? "unrecorded" : receipt.n.toLocaleString()}</span>
      <span>{receipt.first == null ? "Period unrecorded" : `${timeLabel(receipt.first)} – ${timeLabel(receipt.last)}`}</span>
      <span>Engine <code>{receipt.fingerprint ?? "Unrecorded"}</code></span>
      {!compact && receipt.provenance?.data_sha256 ? (
        <details><summary>Data receipt</summary>
          <dl className="evidence-measures">
            <div><dt>Run ID</dt><dd><code>{receipt.id}</code></dd></div>
            <div><dt>Code revision</dt><dd><code>{receipt.provenance.code_commit ?? "Unrecorded"}</code></dd></div>
            <div><dt>Data SHA-256</dt><dd><code>{receipt.provenance.data_sha256}</code></dd></div>
            <div><dt>Archive receipt SHA-256</dt><dd><code>{receipt.provenance.archive_receipt_sha256 ?? "Unrecorded"}</code></dd></div>
          </dl>
        </details>
      ) : null}
    </div>
  );
}
