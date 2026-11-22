import type { Bias, Fact, Packet } from "./types";
import { PLACEHOLDER } from "./validator";

export const NOT_ADVICE = "Information only, not investment advice.";

/** Replaces every [[fact_id]] with the fact's display text. Unknown ids stay visible (the validator rejects them first). */
export function renderText(text: string, byId: ReadonlyMap<string, Fact>): string {
  return text
    .replace(PLACEHOLDER, (m, id: string) => byId.get(id)?.display ?? m)
    .replace(/\brelative score\s+(?=relative score\b)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Written by code, not by a model, and always attached to the verdict. */
export function caveatsFor(packet: Packet): string[] {
  const out: string[] = [];
  if (packet.flags.unmodelledStructurePossible) {
    out.push(
      `Unmodelled structure possible: the Elliott Wave engine does not model diagonals, triangles or complex corrections, and the best count may be a weak fit. Treat any Elliott Wave reading as uncertain. (${packet.flags.unmodelledReasons.map((r) => r.text).join(" ")})`,
    );
  }
  out.push("Elliott Wave scores are a relative score of how well a count fits the rules and guidelines. They are not probabilities.");
  if (packet.unavailable.length > 0) out.push(`Unavailable for this analysis: ${packet.unavailable.map((u) => u.id.replace(/_/g, " ")).join(", ")}. Nothing was inferred from them.`);
  if (packet.instrument.delayed) out.push("The price feed for this instrument is delayed.");
  out.push(NOT_ADVICE);
  return out;
}

/** Chosen by rule from the evidence. A model never sets it. */
export function confidenceFor(packet: Packet, bias: Bias): "low" | "medium" | "high" {
  if (bias === "neutral" || bias === "no_trade") return "low";
  const { balance, count } = packet.evidence;
  const want = bias === "long" ? balance : -balance;
  let level = want >= 0.6 && count >= 5 ? 2 : want >= 0.3 && count >= 3 ? 1 : 0;
  if (packet.flags.unmodelledStructurePossible) level = Math.min(level, 1);
  const htf = packet.signals.find((s) => s.id === "htf.up" || s.id === "htf.down");
  if (htf && (htf.dir === "bull") !== (bias === "long")) level = Math.max(0, level - 1);
  return (["low", "medium", "high"] as const)[level] as "low" | "medium" | "high";
}
