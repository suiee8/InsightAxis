# Architecture

## Perpetual paper analysis

The [registry](../apps/api/src/insightaxis_api/market_registry.json) separates Trading instruments from Phase 22 study membership. Only the explicit perpetual paper request enters [analyzePerp](../apps/web/src/server/perp-plan.ts). The original engine and shadow admission path retain their own decisions.

1. The [M-A1 runner](../scripts/research/ma1_models.py) appends to the local Phase 23 LedgerStore. The [publisher](../scripts/research/publish_ma1.py) recomputes Holm over all registrations. The API reads the digest-pinned artifact in `data/quant-research/phase24` under the configured quant research directory. The report, input receipts and raw files stay local. Check [coverage](MODEL-COVERAGE.md) and [source terms](MODEL-SOURCES.md) before reproduction.
2. The dashboard warms a selected contract independently of Analyze. The [quant routes](../apps/api/src/insightaxis_api/ledger/quant_routes.py) read bounded closed candles, verify the expected last bar and chronology, and attach fresh public context and report status. The server computes confirmed levels and the agent packet with the language model disabled. A missing report removes model evidence. A stale main timeframe blocks the analysis.
3. The browser receives a chart-specific overlay and an immutable journal reference. Only the server can submit a snapshot through the web application. Engine abstentions use the receipt alone. A user can submit the receipt and a candidate ID for [manual paper settlement](../apps/api/src/insightaxis_api/ledger/manual_perp.py). The manual worker operates independently of the shadow switch outside demo mode. Its table has no path to prospective counts, live trades or promotion. See [decisions](DECISION-RECORD.md).

## Workspace boundaries

| Path | Responsibility |
| --- | --- |
| [Web](../apps/web) | Next.js App Router, workspace pages, chart renderer, market worker, analyst API routes, and browser-facing proxy. |
| [API](../apps/api) | FastAPI market history, exchange relay, DuckDB candles, SQLite-backed records and provider settings, alerts, and backtests. |
| [Indicators](../packages/indicators) and [Patterns](../packages/patterns) | Incremental indicators and chart structure used in the worker and analysis. |
| [Elliott Wave](../packages/ew-engine) and [Agent](../packages/agent) | Candidate wave structures, deterministic tools, grounded verdict assembly, and optional model orchestration. |
| [Scripts](../scripts) | Local startup, standalone staging, current browser checks, and evidence publication tools. |

The shared market registry restricts the workspace to the four active Binance instruments. The web gateway keeps the internal API token server-side. [Deployment and security boundaries](DEPLOYMENT.md)

## Data flow

1. **Current quotes.** The worker subscribes to public Binance spot and USD-M mini-ticker streams. Quote views combine stream events with REST snapshots and timestamped stored closes.
2. **Chart data.** The worker loads instrument metadata and candle history through the API. It assembles active bars from venue updates, requests older data and reconnect backfills, and passes windowed data to Lightweight Charts. [Feed details](providers.md)
3. **Analysis.** The Next.js analyst endpoint loads the eligible candles and market context, runs the deterministic tools, and validates the verdict. When a provider is configured, the API performs the model request and keeps the credentials server-side. [Agent package](../packages/agent/README.md)
4. **Research and storage.** The API owns historical candles, verdicts, alerts, and paper records. The statistics publisher reads evidence records and writes snapshots used by the web app. Verified archival replay uses its receipt-backed inputs. [Research provenance](EVIDENCE.md)

## Forward review

The saved analysis contains the original numerical packet, the last closed price, and the timestamps, counts, and hashes of the candle inputs. The ledger reviews a simulated plan against later settled candles within its original horizon. A candle gap stops the review at the contiguous prefix. The review records the observed close, favorable and adverse moves in units of initial stop risk, the exit condition, and a return after estimated fees and slippage. Funding is outside this estimate. For intrabar exits, the calculation omits extremes on the exit candle whose ordering relative to the exit is unknown.

Later engine verdicts can compare up to 60 previously resolved outcomes from the same market, timeframe, setup, side, and engine fingerprint. The two successive groups each need 30 non-overlapping plans. Ambiguous outcomes and results unavailable at decision time are excluded. A negative mean in both groups produces a research flag. The comparison runs alongside the existing verdict rules for evaluation against future observations.

The AI store queues a durable projection of each new analysis. The ledger saves its immutable dossier in the same transaction as the ledger entry, then acknowledges the projection. The outcome and later post-mortem have separate receipts. Counterfactual results use the complete original observation window and original risk as the denominator. Actual execution slippage requires exchange fill receipts. Replay dossiers preserve their archive receipts and stream designation. Full-history replays upload dossier batches before publishing the run.

The Learning page shows separate live, paper, and replay counts. It reports attribution rates and Wilson intervals once a group reaches 30 independent reviewed losses. Registered offline calibration trials use three chronological folds and record the input receipt hashes.

An independent paper lease records one paired decision per four-hour market candle, including abstentions. Its resolver processes only settled forward data. The research promotion pointer and rollback history live in the ledger. Neither the web verdict rules nor the existing paper portfolio read that pointer. The weekly review uses deterministic local summaries by default. A configured review provider can select grounded observations and propose tests through a separate capped task. [Phase 22 design and operations](LEARNING-DESIGN.md#operating-the-learning-loop)

The [design guide](DESIGN-SYSTEM.md) describes the current frontend. The [earlier architecture record](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/architecture.md) retains the implementation notes for prior phases.
