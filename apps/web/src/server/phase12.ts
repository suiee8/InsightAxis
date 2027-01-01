import { readFile } from "node:fs/promises";
import path from "node:path";
import { ACTIVE_MARKETS, activeMarket } from "@/lib/markets";
import { outcomeLabel, PHASE12_FILTERS, TRADE_SORTS, type Phase12Index, type ReferenceSnapshot, type Scope, type Trade, type TradeSort } from "@/lib/phase12";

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

export async function readActiveReference(): Promise<ReferenceSnapshot | null> {
  const saved = await readPhase12<ReferenceSnapshot>("stats/reference.json");
  return saved ? { ...saved, rows: saved.rows.filter(({ symbol }) => activeMarket("binance", symbol)) } : null;
}

export async function readActiveIndex() {
  const index = await readPhase12<Phase12Index>("stats/index.json");
  if (!index) return null;
  const current = (scope: { venue?: string; symbol?: string }) => Boolean(activeMarket(scope.venue, scope.symbol));
  return {
    ...index,
    replays: index.replays.filter(current),
    backtests: index.backtests.filter(current),
    watches: (index.watches ?? []).filter(current),
    paper_scopes: index.paper_scopes?.filter(current),
    coverage: (index.coverage ?? []).filter((row) => ACTIVE_MARKETS.some((market) =>
      row.market === (market.marketType === "spot" ? "spot" : "um") &&
      row.symbol === market.symbol.split(":")[0]?.replace("/", ""))),
    pools: {},
  };
}

export async function readCollectionIndex() {
  const index = await readActiveIndex();
  if (index) delete index.benchmarks;
  return index;
}

export function scopeSummary({ meta, stress, groups, dated_path }: Scope) {
  return { meta, stress, groups, ...(dated_path === undefined ? {} : { dated_path }) };
}

export function tradePage(snapshot: Scope, params: URLSearchParams) {
  const pageSize = 50;
  const pageNumber = Number(params.get("page") ?? "1");
  const requested = Number.isSafeInteger(pageNumber) ? Math.max(1, pageNumber) : 1;
  const filtered = snapshot.trades.filter((trade) =>
    PHASE12_FILTERS.every((key) => !params.get(key) || (trade[key] ?? "Unrecorded") === params.get(key)),
  );
  const sort = TRADE_SORTS.find((key) => key === params.get("sort"));
  if (sort) {
    const order = params.get("order") === "desc" ? -1 : 1;
    const value = (row: Trade, key: TradeSort) => key === "outcome" ? outcomeLabel(row.outcome) : row[key];
    filtered.sort((a, b) => {
      const left = value(a, sort);
      const right = value(b, sort);
      if (left == null) return right == null ? 0 : 1;
      if (right == null) return -1;
      return order * (typeof left === "number" && typeof right === "number"
        ? left - right : String(left).localeCompare(String(right), "en-US"));
    });
  }
  const page = Math.min(requested, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const facets = Object.fromEntries(PHASE12_FILTERS.map((key) =>
    [key, [...new Set(snapshot.trades.map((trade) => trade[key] ?? "Unrecorded"))].sort()],
  ));
  const { meta, stress, groups } = snapshot;
  return { meta, stress, groups, trades: filtered.slice((page - 1) * pageSize, page * pageSize),
    filtered: filtered.length, page, pageSize, facets };
}

function csvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? "");
  return '"' + (typeof value === "string" && /^[\s=+@-]/.test(raw) ? "'" + raw : raw).replaceAll('"', '""') + '"';
}

export function tradeCsv(scope: Scope, params: URLSearchParams): string {
  const { meta } = scope;
  const fields: (keyof Trade)[] = ["id", "symbol", "venue", "timeframe", "created_at", "exit_ts", "bias", "confidence", "band",
    "setup", "outcome", "regime", "entry", "stop", "target1", "r_gross", "net_r", "cost_r", "bars", "fingerprint"];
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
