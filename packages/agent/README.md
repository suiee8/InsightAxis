# agent (Phase 6)

Analyst agent: runs the deterministic tools, builds the analysis packet, calls the LLM chosen
in Settings > AI Models (bring your own key, config-driven provider registry, no default
vendor), validates every number against tool output, and falls back to an engine-only verdict.
Not implemented yet.
