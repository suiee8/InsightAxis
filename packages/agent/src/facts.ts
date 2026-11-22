import type { Fact } from "./types";

export const AGENT_VERSION = "1.0.0";

const nf = (digits: number): Intl.NumberFormat => new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** How each kind of fact is written, the same way everywhere (verdict text, packet, UI). */
export function display(fmt: Fact["fmt"], value: Fact["value"], precision: number): string {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return value;
  if (!Number.isFinite(value)) return "n/a";
  switch (fmt) {
    case "price":
      return nf(precision).format(value);
    case "pct":
      return `${nf(2).format(value)}%`;
    case "ratio":
      return nf(2).format(value);
    case "int":
      return nf(0).format(value);
    case "volume":
      return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value);
    case "score":
      return `relative score ${nf(2).format(value)}`;
    case "weight":
      return `relative weight ${nf(0).format(value)}, uncalibrated`;
    default:
      return String(value);
  }
}

export class FactSink {
  readonly facts: Fact[] = [];

  constructor(
    readonly tool: string,
    readonly precision: number,
  ) {}

  add(id: string, label: string, value: Fact["value"], fmt: Fact["fmt"]): string {
    this.facts.push({ id, label, value, fmt, display: display(fmt, value, this.precision), tool: this.tool });
    return id;
  }
}
