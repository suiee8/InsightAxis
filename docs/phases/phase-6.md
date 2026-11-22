# Phase 6: analyst agent and Settings > AI Models

## What exists now

- `packages/agent`: eleven deterministic tools, the analysis packet (with a SHA-256 hash), the validator, the engine-only verdict and the orchestrator.
- `apps/api/.../ai`: provider presets, AES-256-GCM key storage, Test connection, the fallback chain, tool-calling gate, saved verdicts.
- `apps/web`: `/api/analyze` (server side), the `/api/ai/*` allow-list proxy, the verdict card on the dashboard, Settings > AI Models, saved analyses on Collection.
- `packages/ew-engine`: `unmodelledStructure()` for the unmodelled-structure flag.

## Your five requirements

1. **Relative score, not probability.** Every Elliott Wave score is a fact with format `score`, which always renders as `relative score 0.63`. The validator rejects "probability", "probable", "odds", "chance", "likelihood", and the word "score" without "relative" in front. The flag `unmodelledStructurePossible` is set from the intermediate and major degrees when there is no passing count, the best count scores under 0.5, only wave-4 overlap is broken (diagonal), the last four legs contract (triangle), or two corrections in a row overlap (complex correction). The validator then requires `acknowledges_unmodelled_structure: true` and text that says so. The code also attaches a fixed caveat, so the verdict says it even if a model were skipped. Confidence is capped at medium while the flag is set.
2. **Unavailable inputs.** Volume delta, CVD and order-book imbalance are produced only when the data exists (taker split on the bars; Binance spot for the book). Otherwise the packet lists them under `unavailable` with a reason, and the validator rejects any sentence that talks about them without a negation ("unavailable", "no data", "cannot", "without", ...). The same rule covers derivatives, macro and the higher timeframe. The packet carries `enginesUsed` (indicators, patterns, ew-engine, each tool, with versions) and `unavailable`.
3. **Presets.** See the table below. Nothing is marked as working before Test connection passes with the user's key.
4. **The backend runs the tools.** The Next server runs all tools and sends one call with the packet. Model-driven tool calling happens only when the provider has it enabled and its last Test connection passed the tool check. The API enforces this again: a `tools` request skips every other provider and returns `tools_not_allowed` when none qualifies; the agent then falls back to the one-call mode. Changing a provider's key, model or address clears its test result and turns tool calling off.
5. **Engine-only verdict and provider record.** No provider, all providers failing, or two failed validations produce an engine-only verdict, built from the same placeholder text and checked by the same validator (a test runs it on 22 different markets). Every verdict stores `source`, `provider` (label, preset, model) or `null`, every attempt (provider, model, outcome, ms), the fallback reason, the packet hash, engines used and unavailable inputs.

## Preset documentation check (2026-11-22)

This is a reading of each provider's documentation, not a live call. `documented` means the attribute was found in the provider's current docs. `unverified` means it was not found, and the UI shows an "Unverified preset" badge naming the part.

| Preset | Base URL | Auth | Model list | Chat | Extra field |
| --- | --- | --- | --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | Bearer | `GET /models` | `/chat/completions` | |
| Google Gemini (OpenAI-compatible) | `https://generativelanguage.googleapis.com/v1beta/openai` | Bearer | `GET /models` | documented | |
| Mistral | `https://api.mistral.ai/v1` | Bearer | `GET /models` | documented | |
| Groq | `https://api.groq.com/openai/v1` | Bearer | `GET /models` | documented | |
| Together AI | `https://api.together.ai/v1` (the old `api.together.xyz` host is outdated) | Bearer | `GET /models` | documented | |
| OpenRouter | `https://openrouter.ai/api/v1` | Bearer | `GET /models` (public) | documented | |
| Cloudflare Workers AI | `https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1` | Bearer (API token) | `GET .../accounts/{account_id}/ai/models/search` | documented | `account_id` |
| Anthropic (optional) | `https://api.anthropic.com` | Bearer (`x-api-key` also accepted per docs) | `GET /v1/models` | `/v1/messages` | `anthropic-version` (editable) |
| Ollama (local) | `http://localhost:11434/v1` | none | `GET /models` | documented | |
| DeepSeek | `https://api.deepseek.com` | Bearer | **unverified**: response shown, request path not | documented | |
| xAI | `https://api.x.ai/v1` | Bearer | **unverified** | **unverified**: docs checked show `/responses` | |
| Fireworks AI | `https://api.fireworks.ai/inference/v1` | Bearer | **unverified**: not on the compatibility page | documented | |
| Azure OpenAI | `https://{resource}.openai.azure.com/openai/v1` | `api-key` header | **unverified**: use the deployment name as the model | documented | `resource` |
| Custom OpenAI-compatible | yours | Bearer, optional | `{base}/models` | `{base}/chat/completions` | all **unverified** |

Source pages are in `apps/api/src/insightaxis_api/ai/presets.py` and are served by `GET /api/v1/ai/presets`. The `anthropic-version` default (`2026-10-21`) is the value in Anthropic's current docs example. Nothing is preselected and no vendor is a default.

## Verified, assumed, decided

**Verified in this commit** (measured):

| Check | Result |
| --- | --- |
| Agent unit tests (`npm test -w @insightaxis/agent`) | 49 pass |
| ew-engine (includes 9 new unmodelled-structure tests) | 45 pass |
| API (`pytest`; 63 new AI tests) | 181 pass, 5 skipped (network); `ruff check` and `ruff format --check` clean |
| Web unit (includes 15 new server tests) | 88 pass |
| Web `tsc`, `eslint`, `next build` | 0 errors, 0 problems, build passes |
| Browser Phase 6 against Docker, with a mock provider | 54/54 |
| Browser smoke, Phase 3, 4, 5 against Docker | 25/25 (first run 24/25: tick-to-pixel p95 279 ms while the machine was busy, rerun p95 53 ms), 32/32, 14/14, 21/21 |

The key-safety tests were checked by mutation: logging the key in the failure path made `test_no_log_line_contains_a_key` fail.

What the mock-provider tests show: the settings API, key encryption (round trip, tamper, wrong secret, key copied to another row), no key in any response, log line, error text, browser storage, cookie, `docker logs` output or database file, chain order and attempt records, tool-calling gate, URL safety (metadata and link-local always blocked, plain http only for localhost and `host.docker.internal`, no redirects), foreign-Origin refusal, the validator rejecting bare numbers, probability wording, CVD claims on Bybit, missing unmodelled acknowledgement, and fallback to the engine-only verdict.

**Could not be tested live.** There are no provider keys here.

- No real provider was called. No preset was shown to work. Request and response shapes for each provider come from documentation and from the mock.
- Test connection has never run against a real provider. Its three checks (model list, chat, tool call) are exercised against a mock OpenAI-compatible server and, for the Anthropic message translation, a mock `/v1/messages`.
- Model-driven tool calling was tested with a scripted mock, not a real model. Real models may follow the answer format less well than the mock; the validator then rejects the answer and the engine-only verdict is shown.
- The Anthropic request translation (system, tool_use, tool_result) is unit-tested but not seen by Anthropic.

**Decisions and limits**

- A model writes JSON with fact-id placeholders, never numbers. Plans (entry, stop, targets) are tool output; the model picks a plan id or none. Confidence is set by rule.
- A model's bias is rejected when the evidence balance opposes it by 0.25 or more.
- The book reading is a roughly two-second sample of the Binance spot depth stream taken when you press Analyze. It is not history. If the container cannot reach Binance, the verdict lists it as unavailable.
- Unmodelled-structure detection is a rule-based heuristic on pivots. It says a structure may be one of those, never that it is. It watched the intermediate and major degrees only, because minor is noisy.
- Keys are encrypted with `IA_MASTER_SECRET`. Without it a random secret is stored in the data volume next to the database, so a copied volume exposes the keys. Set the variable for the stronger setup.
- Writes to AI settings from a browser origin that is not in `IA_CORS_ORIGINS` are refused. The API port is bound to 127.0.0.1 only. There is no login: anyone who can reach the API on the machine can use stored keys through `/ai/complete`. Phase 8 hardening should decide on a local token.
- No chart overlay of the plan yet, no verdict ledger outcomes (Phase 7), no import of keys from environment variables.
- `macro_context` uses delayed Yahoo quotes through the existing API; OpenBB is not installed.
- The text of the "EXECUTION MODE" rules was not available to me when this phase was built. I followed the standing rules I do have: stop after the phase, report verified, assumed and decided separately, no unmeasured claims.
