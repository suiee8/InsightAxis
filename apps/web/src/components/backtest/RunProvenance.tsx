export interface Provenance {
  data_sha256: string;
  code_commit: string | null;
  code_sha256: string;
  engine_fingerprint: string;
  random_seed: number;
}

export function RunProvenance({ run, data }: { run?: string | undefined; data?: Provenance | undefined }) {
  if (!data) return null;
  return (
    <details className="ai-block">
      <summary>Run provenance</summary>
      <dl className="bt-metrics" style={{ overflowWrap: "anywhere" }}>
        {run ? <><dt>Run ID</dt><dd><code>{run}</code></dd></> : null}
        <dt>Data SHA-256</dt><dd><code>{data.data_sha256}</code></dd>
        <dt>Code commit</dt><dd><code>{data.code_commit ?? "Unavailable"}</code></dd>
        <dt>Code SHA-256</dt><dd><code>{data.code_sha256}</code></dd>
        <dt>Engine fingerprint</dt><dd><code>{data.engine_fingerprint}</code></dd>
        <dt>Random seed</dt><dd>{data.random_seed}</dd>
      </dl>
    </details>
  );
}
