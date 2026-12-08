"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

const ReferenceTools = dynamic(() => import("./phase12/ReferenceTools").then((mod) => mod.ReferenceTools));
const EvidenceStats = dynamic(() => import("./evidence/EvidenceStatsPanel").then((mod) => mod.EvidenceStatsPanel));

export function WorkspaceDisclosure({ section }: { section: "reference" | "atlas" }) {
  const [open, setOpen] = useState(false);
  const reference = section === "reference";
  return (
    <details className={reference ? "wrap-wide workspace-disclosure" : "workspace-disclosure"}
      onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{reference ? "Reference tools" : "Atlas evidence"}</summary>
      {open && (reference ? <ReferenceTools initial={null} /> : <EvidenceStats title="Atlas evidence" />)}
    </details>
  );
}
