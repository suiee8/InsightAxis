import { changeMindOf } from "./extras";
import type { ModelOutput } from "./validator";
import type { Bias, Packet, Signal } from "./types";

/** Smallest evidence balance at which the engine-only verdict leans a way. */
export const LEAN = 0.25;

/** Shows the first numeric fact behind a signal, if it has one. */
const NUMERIC = new Set(["price", "pct", "ratio", "volume", "score"]);
function ph(packet: Packet, ids: string[]): string {
  const f = ids.map((i) => packet.facts.find((x) => x.id === i)).find((x) => x && NUMERIC.has(x.fmt));
  return f ? ` ([[${f.id}]])` : "";
}

/**
 * The verdict built from the tools alone: no model, no network. It is written in the same placeholder form as a
 * model's answer and must pass the same validator, so the two paths cannot drift apart.
 */
export function engineOutput(packet: Packet): ModelOutput {
  const bal = packet.evidence.balance;
  const lean: Bias = bal >= LEAN ? "long" : bal <= -LEAN ? "short" : "neutral";
  const plan = lean === "long" || lean === "short" ? packet.plans.find((p) => p.id === lean && p.valid) : undefined;
  const bias: Bias = plan ? lean : lean === "neutral" ? "neutral" : "no_trade";
  const sorted = [...packet.signals].sort((a, b) => b.weight - a.weight);
  const same: Signal[] = sorted.filter((s) => (bias === "long" ? s.dir === "bull" : bias === "short" ? s.dir === "bear" : true));
  const against: Signal[] = sorted.filter((s) => (bias === "long" ? s.dir === "bear" : bias === "short" ? s.dir === "bull" : false));
  const reasons = (bias === "neutral" || bias === "no_trade" ? sorted : same).slice(0, 5).map((s) => `${s.text}${ph(packet, s.facts)}.`);
  const risks = against.slice(0, 3).map((s) => `Against the idea: ${s.text.charAt(0).toLowerCase()}${s.text.slice(1)}${ph(packet, s.facts)}.`);
  const ew = ["intermediate", "major", "minor"].find((d) => packet.facts.some((f) => f.id === `ew.${d}.score`));
  if (ew) reasons.push(`Elliott Wave, ${ew} degree: the best count is [[ew.${ew}.type]], waves [[ew.${ew}.waves]], [[ew.${ew}.score]].`);
  let summary: string;
  if (plan) {
    summary = `The engines lean ${bias}: evidence balance [[evidence.balance]] from [[evidence.signals]] signals. Plan: entry [[${plan.entry}]], stop [[${plan.stop}]], first target [[${plan.targets[0]}]] (reward to risk [[${plan.rr[0]}]]).`;
    risks.push(`The idea fails if price closes beyond the stop at [[${plan.stop}]].`);
  } else if (bias === "no_trade") {
    summary = `The evidence leans ${lean} (balance [[evidence.balance]]), but the ${lean} plan is not valid: the stop is too close or the first target pays less than the risk taken. No trade.`;
  } else {
    summary = `The evidence is mixed (balance [[evidence.balance]] from [[evidence.signals]] signals), so the engines have no directional lean.`;
  }
  if (packet.flags.unmodelledStructurePossible) summary += " The Elliott Wave structure may be a diagonal, triangle or complex correction, which the engine does not model, so treat that reading as uncertain.";
  const out: ModelOutput = { bias, plan_id: plan ? plan.id : null, summary, reasons, risks, change_my_mind: changeMindOf(packet, bias, plan) };
  if (packet.flags.unmodelledStructurePossible) out.acknowledges_unmodelled_structure = true;
  return out;
}
