# Licenses

[MIT](LICENSE) is the release candidate licence for InsightAxis's own material and matches the package declarations. Maintainer confirmation is pending. MIT preserves the copyright and permission notice and includes a warranty and liability disclaimer. Apache-2.0 adds an express patent grant, patent termination and additional redistribution requirements including relevant NOTICE material and marking modified files. Choosing Apache-2.0 would require updating the project declarations and confirming contributor rights. Either choice leaves each dependency licence and its obligations in place.

See the [locked dependency inventory](docs/dependency-licenses.md) for direct, transitive, platform and development packages. The tables below highlight runtime and distribution considerations.

## Shipped in the app

| Component | Version | License | How it is used |
|---|---|---|---|
| Next.js | 16.4.6 | MIT | Web framework (App Router, Turbopack) |
| React / React DOM | 19.2.9 | MIT | UI |
| babel-plugin-react-compiler | 1.0.0 | MIT | React Compiler (build time) |
| Tailwind CSS | 4.3.3 | MIT | Styling utilities |
| Zustand | 5.1.0 | MIT | Client state |
| fancy-canvas | 2.1.0 | MIT | Canvas types used by the drawing primitive (already a dependency of Lightweight Charts) |
| Three.js | 0.187.0 | MIT | Interactive Charging Bull on the Dashboard |
| Bricolage Grotesque | Fontsource 5.3.1 | SIL OFL 1.1 | Self-hosted Latin wordmark font and accompanying license in `apps/web/public/fonts/`. |
| Latin Modern Roman 10 Italic | | GUST Font License | Italic page headings. Unmodified font and license in `apps/web/public/fonts/`. |
| TradingView Lightweight Charts™ | 5.2.1 | Apache-2.0 | Chart engine. The web app ships the upstream [license](apps/web/public/licenses/lightweight-charts/LICENSE.txt) and [NOTICE](apps/web/public/licenses/lightweight-charts/NOTICE.txt). The site footer displays the attribution and links to TradingView and the license. |
| FastAPI | 0.165.0 | MIT | API |
| Starlette | 1.10.0 | BSD-3-Clause | ASGI toolkit (via FastAPI) |
| Uvicorn | 0.54.0 | BSD-3-Clause | ASGI server |
| Pydantic / pydantic-settings | 2.14.4 / 2.16.3 | MIT | Schemas, validation, settings |
| ccxt | 4.5.93 | MIT | Exchange history (REST); backend relay fallback from Phase 2 |
| aiohttp | 3.14.5 | Apache-2.0 AND MIT | HTTP client used by ccxt |
| cryptography | 50.0.2 | Apache-2.0 OR BSD-3-Clause | Credential encryption and Web Push support. Bundled components carry their own notices. |
| certifi | 2026.11.20 | MPL-2.0 | Certificate bundle used by the HTTP stack. Preserve its notices when redistributing. |
| orjson | 3.13.0 | MPL-2.0 AND (Apache-2.0 OR MIT) | JSON log encoding (unmodified library; MPL file-level copyleft does not reach our code) |
| numpy | 2.5.5 | BSD-3-Clause (+ bundled permissive) | Numerics |
| Polars | 2.1.0 | MIT | Columnar computation (Phase 2+) |
| numba / llvmlite | 0.68.1 / 0.50.0 | BSD-2-Clause; llvmlite BSD-2-Clause AND Apache-2.0 WITH LLVM-exception | JIT for heavy loops (Phase 3+) |
| TA-Lib (Python wrapper) | 0.8.3.post1 | BSD-2-Clause | Batch indicators, 61 CDL patterns, parity fixtures |
| TA-Lib C library (bundled in the wheel) | 0.8.3 | BSD-3-Clause | Used through the wrapper |
| DuckDB | 2.0.1 | MIT | OHLCV store and Parquet export |
| yfinance | 1.8.0 | Apache-2.0 | Yahoo Finance history, search and quotes. The library is Apache-2.0; **Yahoo's data is for personal use** under Yahoo's terms and is not licensed for redistribution. Charts mark it as delayed. |
| pandas | 3.1.1 | BSD-3-Clause | Used by yfinance and for DuckDB upserts |
| websockets | 17.4 | BSD-3-Clause | Uvicorn WebSocket support (relay) |

## Development and test only (not shipped)

| Component | Version | License |
|---|---|---|
| TypeScript | 5.9.3 | Apache-2.0 |
| Vitest | 5.1.1 | MIT |
| ESLint / eslint-config-next | 9.39.5 / 16.4.6 | MIT |
| playwright-core | 1.65.1 | Apache-2.0 (drives the locally installed Edge/Chrome; no browser download) |
| axe-core | 4.14.1 | MPL-2.0 (accessibility checks in `scripts/e2e/phase8.mjs`; not shipped, not linked into the app) |
| http-ece | 1.2.1 | MIT (decrypts push messages in an API test as an independent reference; not shipped) |
| pytest, pytest-asyncio | 9.2.0, 1.5.0 | MIT, Apache-2.0 |
| httpx2 | 2.16.2 | BSD-3-Clause |
| Ruff | 0.17.6 | MIT |

## Kept out of the core (copyleft or source-available)

| Component | License | Policy |
|---|---|---|
| OpenBB Platform / ODP | AGPL-3.0 | Optional provider only, run as a separate local process and called over HTTP (Phase 2+). Never imported into the API. |
| backtesting.py | AGPL-3.0 | Reference only. Not a dependency. |
| backtrader | GPL-3.0 | Reference only. Not a dependency. |
| freqtrade | GPL-3.0 | Reference only. Not a dependency. |
| vectorbt (open-source edition) | Apache-2.0 **with Commons Clause** | Not OSI open source: forbids selling a product whose value derives substantially from it. Phase 7 defaults to a custom vectorized engine (Polars/numba); vectorbt would only be an optional, separately installed extra. |

## Candidates under evaluation

| Component | License | Status |
|---|---|---|
| KLineChart | Apache-2.0 | Evaluated in Phase 3 as the drawing-tool layer. |
| Apache ECharts | Apache-2.0 | Non-time-series panels (Phase 5+). |
| technicalindicators | MIT | Possible cross-check; the streaming engine is in-house (`packages/indicators`). |
| TradingView Advanced Charts | Proprietary (licensed to companies for public web projects) | Optional engine behind a feature flag, off by default; requires your own license and files. |


## Fonts and design attribution

The starfield and opening particles are adapted from the Facet Crystal Observatory template supplied by the maintainer, who confirmed permission to reuse and commit it. The template retains its own rights. The Latin Modern Roman italic font by Bogusław Jackowski and Janusz M. Nowacki is distributed under its [GUST Font License](apps/web/public/fonts/GUST-FONT-LICENSE.txt).

## Data and services

- **Binance public data.** The app can fetch exchange history and public archive files. Binance service terms and the [Binance Public Data project](https://github.com/binance/binance-public-data) govern their respective service and archive access. The project’s software licence grants no separate rights to redistribute exchange data. [Binance terms](https://www.binance.com/en/terms)
- **Yahoo Finance.** The optional legacy connection is intended for personal use and shows delayed data. The yfinance package licence applies to the library. Yahoo’s separate terms apply to quotes and history. [Yahoo terms](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html)
- **Repository contents.** The repository contains no market data files. The tracked evidence reports contain aggregate findings and provenance, and the tracked numerical test fixtures contain generated inputs. Imported archives, data stores and credentials live in local, ignored paths.
- **Optional tools.** AGPL/GPL tools above are outside the core dependency graph. MPL components such as orjson, certifi and optional development tools have file-level obligations. Retain their licence and copyright notices when distributing those components. For binary bundles review licence and NOTICE files from the exact wheels and npm packages you ship.
