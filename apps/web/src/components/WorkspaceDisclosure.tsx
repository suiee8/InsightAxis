"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { PUBLIC_MODE } from "@/lib/config";

const ReferenceTools = dynamic(() => import("./phase12/ReferenceTools").then((mod) => mod.ReferenceTools));

const TradeJournal = dynamic(() => import("./phase12/ReferenceInputs").then((mod) => mod.TradeJournal));

export function WorkspaceDisclosure() {
  const [open, setOpen] = useState(false);
  return (
    <details className="workspace-disclosure" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{PUBLIC_MODE === "demo" ? "Manual trade journal" : "Market reference"}</summary>
      {open && (PUBLIC_MODE === "demo" ? <TradeJournal /> : <ReferenceTools initial={null} />)}
    </details>
  );
}
