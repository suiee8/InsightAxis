"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

const ReferenceTools = dynamic(() => import("./phase12/ReferenceTools").then((mod) => mod.ReferenceTools));

export function WorkspaceDisclosure() {
  const [open, setOpen] = useState(false);
  return (
    <details className="workspace-disclosure" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Market reference</summary>
      {open && <ReferenceTools initial={null} />}
    </details>
  );
}
