import { readFile } from "node:fs/promises";
import path from "node:path";
import { PHASE12_FILTERS, type Phase12Index, type Scope, type Trade } from "@/lib/phase12";

export const validScope = (id: string) => /^(?:paper|p-[a-f0-9]{16}|[a-f0-9]{16,32})$/.test(id);

export async function readPhase12<T>(relative: string): Promise<T | null> {
  const root = process.env.IA_PHASE12_DIR;
  if (!root) return null;
  try {
    return JSON.parse(await readFile(path.join(root, relative), "utf-8")) as T;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function readCollectionIndex() {
  const index = await readPhase12<Phase12Index>("stats/index.json");
  if (index) delete index.benchmarks;
  return index;
}

export function tradePage(snapshot: Scope, params: URLSearchParams) {
  const pageSize = 50;
  const pageNumber = Number(params.get("page") ?? "1");
  const requested = Number.isSafeInteger(pageNumber) ? Math.max(1, pageNumber) : 1;
  const filtered = snapshot.trades.filter((trade) =>
    PHASE12_FILTERS.every((key) => !params.get(key) || (trade[key] ?? "Unrecorded") === params.get(key)),
  );
  const page = Math.min(requested, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const facets = Object.fromEntries(PHASE12_FILTERS.map((key) =>
    [key, [...new Set(snapshot.trades.map((trade) => trade[key] ?? "Unrecorded"))].sort()],
  ));
  return { ...snapshot, trades: filtered.slice((page - 1) * pageSize, page * pageSize),
    filtered: filtered.length, page, pageSize, facets };
}

function csvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? "");
  return '"' + (typeof value === "string" && /^[\s=+@-]/.test(raw) ? "'" + raw : raw).replaceAll('"', '""') + '"';
}

export function tradeCsv(scope: Scope, params: URLSearchParams): string {
  const { meta } = scope;
  const fields: (keyof Trade)[] = ["id", "symbol", "venue", "timeframe", "created_at", "exit_ts", "bias", "confidence",
    "setup", "outcome", "regime", "entry", "stop", "target1", "net_r", "cost_r", "fingerprint"];
  const rows = scope.trades.filter((trade) =>
    PHASE12_FILTERS.every((key) => !params.get(key) || (trade[key] ?? "Unrecorded") === params.get(key)),
  );
  const provenance = [meta.source, meta.id, meta.n, meta.first, meta.last, meta.fingerprint, meta.provenance?.code_commit,
    meta.provenance?.data_sha256, meta.provenance?.archive_receipt_sha256];
  return [
    ["source", "population_id", "population_n", "period_start_ms", "period_end_ms", "population_fingerprint",
      "code_commit", "data_sha256", "archive_receipt_sha256", ...fields].join(","),
    ...rows.map((trade) => [...provenance, ...fields.map((key) => trade[key])].map(csvCell).join(",")),
  ].join("\r\n") + "\r\n";
}
