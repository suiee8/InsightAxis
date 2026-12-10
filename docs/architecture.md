# Architecture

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

The [design guide](DESIGN-SYSTEM.md) describes the current frontend. The [earlier architecture record](https://github.com/suiee8/InsightAxis/blob/92578018b2b643af5b566655e9a604b6bae6eee5/docs/architecture.md) retains the implementation notes for prior phases.
