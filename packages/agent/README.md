# agent

Deterministic analyst: tools, analysis packet, validator, engine-only verdict and orchestrator.
A model, when one is configured, only writes words around numbers the tools produced.
Details and the verification record: [docs/phases/phase-6.md](../../docs/phases/phase-6.md).

```
npm test -w @insightaxis/agent
```

- `analyze(input)` runs everything and returns a `Verdict`. Pass `llm: null` for an engine-only verdict.
- `prepare(input)` stops after the packet (used by tests and the hash).
- Fact ids are the only way a verdict can contain a number: `[[price.last]]` in model text becomes the tool's display text.
