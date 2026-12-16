"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const CommandPalette = dynamic(() => import("./CommandPalette").then(module => module.CommandPalette), { ssr: false });

export function SearchLauncher() {
  const [open, setOpen] = useState<boolean | null>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat ||
          (!open && document.querySelector("dialog[open]"))) return;
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        setOpen(previous => !previous);
      } else if (event.key === "/" && !typing && !open) {
        event.preventDefault();
        setOpen(true);
      }
    }
    const launch = () => setOpen(true);
    window.addEventListener("ia:search", launch);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("ia:search", launch);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Keep the dialog mounted after its first use so browsing preserves the query and filters.
  return open === null ? null : <CommandPalette open={open} setOpen={setOpen} />;
}
