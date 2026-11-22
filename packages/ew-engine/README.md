# ew-engine

Deterministic Elliott Wave engine (Phase 5). ATR-adaptive pivots at three degrees, enumeration of impulse and
correction labelings, hard-rule rejection, guideline scoring, invalidation events. Closed bars only; no lookahead,
no repaint. The engine names candidates and says why; the agent (Phase 6) only explains and chooses among them.

Rules, scoring and limits: `docs/phases/phase-5.md`. Tests: `npm test -w @insightaxis/ew-engine`.