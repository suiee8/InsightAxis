export type EdgeStatus = "Unvalidated" | "Validated in replay" | "Validated in forward paper test";

export const PAPER_ONLY = "Unvalidated: paper trading only";

export function edgeStatus(value: unknown): EdgeStatus {
  if (value === "Validated in replay" || value === "Validated in forward paper test") return value;
  return "Unvalidated";
}

export function EdgeStatusLabel({ status }: { status?: EdgeStatus | undefined }) {
  const value = edgeStatus(status);
  return (
    <p className={value === "Unvalidated" ? "vd-flag" : "ai-sub"} role="note">
      <strong>Edge status</strong> · {value === "Unvalidated"
        ? <span className="badge" data-state="unvalidated"><span aria-hidden="true">⚠</span>{PAPER_ONLY}</span>
        : value}
    </p>
  );
}
