import { isPublicArchiveOnly, publicCollection } from "@/server/public-collection";
import { protect } from "@/server/session";
import { demoSnapshot } from "@/server/demo";
import { appMode } from "@/server/mode";
import { NextResponse } from "next/server";
import { ACTIVE_MARKETS, activeMarket } from "@/lib/markets";
import { PHASE12_INTERVALS, type Batch, type Freshness, type Phase12Index, type Scope } from "@/lib/phase12";
import { internalApi } from "@/server/analysis";
import { sameOrigin } from "@/server/guard";
import { readActiveIndex, readActiveReference, readCollectionIndex, readPhase12, scopeSummary, tradeCsv, tradePage, validScope } from "@/server/phase12";
import { internalFetch, authHeaders } from "@/server/token";
import { publishedBenchmarks } from "@/server/published-benchmarks";

const options = { headers: { "cache-control": "no-store" } };

function defaultReplay(index: Phase12Index | null, symbol = "BTC/USDT") {
  const receipt = index?.replays.find((run) => run.symbol === symbol && run.timeframe === "4h");
  return receipt && validScope(receipt.id) ? readPhase12<Scope>(`stats/${receipt.id}.json`) : null;
}

async function handleGET(req: Request) {
  if (isPublicArchiveOnly()) {
    const query = new URL(req.url).searchParams;
    const view = query.get("view");
    if (query.size === 1 && (view === "collection" || view === "evidence")) {
      const data = view === "collection" ? publicCollection() : { source: "published", benchmarks: publishedBenchmarks() };
      return NextResponse.json({ index: null, batch: null, freshness: null, ...data }, options);
    }
  }
  if (appMode() === "demo") return demoSnapshot(req);
  const params = new URL(req.url).searchParams;
  const id = params.get("scope");
  if (id) {
    if (!validScope(id)) return NextResponse.json({ detail: "Unknown scope." }, { status: 404 });
    const snapshot = await readPhase12<Scope>(`stats/${id}.json`);
    if (!snapshot) return NextResponse.json({ detail: "This scope is awaiting materialization." }, { status: 404 });
    if (snapshot.meta.venue && snapshot.meta.symbol && !activeMarket(snapshot.meta.venue, snapshot.meta.symbol)) {
      return NextResponse.json({ detail: "This market is outside the active workspace." }, { status: 404 });
    }
    if (params.get("export") === "csv") {
      return new Response(tradeCsv(snapshot, params), { headers: {
        ...options.headers, "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="insightaxis-${id}.csv"`,
      } });
    }
    if (params.get("view") === "summary") return NextResponse.json(scopeSummary(snapshot), options);
    return NextResponse.json(tradePage(snapshot, params), options);
  }
  if (params.get("view") === "collection") {
    const index = await readCollectionIndex();
    const symbol = index?.replays.some((run) => run.symbol === "BTC/USDT")
      ? "BTC/USDT" : index?.replays.flatMap((run) => run.symbol ? [run.symbol] : []).sort()[0];
    const saved = await defaultReplay(index, symbol);
    return NextResponse.json({ index, batch: null, freshness: null,
      defaultPage: saved ? tradePage(saved, new URLSearchParams()) : null }, options);
  }
  if (params.get("view") === "reference") {
    return NextResponse.json(await readActiveReference(), options);
  }
  const [index, batch, freshness] = await Promise.all([
    readActiveIndex(),
    readPhase12<Batch>("seed-progress.json"),
    readPhase12<Freshness>("stats/freshness.json"),
  ]);
  if (params.get("view") === "evidence") {
    const saved = await defaultReplay(index);
    const benchmarks = index?.benchmarks?.length ? undefined : publishedBenchmarks();
    return NextResponse.json({ index, batch, freshness, benchmarks, defaultScope: saved ? scopeSummary(saved) : null }, options);
  }
  return NextResponse.json({ index, batch, freshness }, options);
}

async function handlePOST(req: Request) {
  if (appMode() === "demo") return demoSnapshot(req);
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  const body = await req.json().catch(() => null) as { action?: string } | null;
  if (body?.action !== "start-default-paper" && body?.action !== "pause-default-paper") {
    return NextResponse.json({ detail: "Unknown paper watch action." }, { status: 400 });
  }
  const enabled = body.action === "start-default-paper";
  const scopes = ACTIVE_MARKETS.filter((market) => market.marketType === "spot").flatMap(({ venue, symbol }) =>
    PHASE12_INTERVALS.map((timeframe) => ({ venue, symbol, timeframe, enabled })),
  );
  const results = await Promise.allSettled(scopes.map(async (scope) => {
    const response = await internalFetch(fetch, `${internalApi()}/api/v1/evidence/paper/watch`, {
      method: "POST", body: JSON.stringify(scope), signal: AbortSignal.timeout(8_000),
      headers: { "content-type": "application/json", ...authHeaders() },
    });
    if (!response.ok) throw new Error(response.statusText);
  }));
  const changed = results.filter((result) => result.status === "fulfilled").length;
  return NextResponse.json({ changed, expected: scopes.length },
    { ...options, status: changed === scopes.length ? 200 : 409 });
}

export const GET = protect(handleGET);

export const POST = protect(handlePOST);
