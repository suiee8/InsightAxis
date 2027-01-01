"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

const steps = [
  ["Choose a market", "Compare Bitcoin, Ethereum, gold and silver on the dashboard. Check the quote time before opening a chart.", "Explore markets", "/atlas"],
  ["Read the chart", "Choose a market in the watchlist and select a candle interval. Check the feed status above the chart. Bar replay steps through completed candles.", "Open Trading", "/trading"],
  ["Plan a paper trade", "Use the planner to compare potential gains and losses before saving a practice plan. No orders go to an exchange.", "Open Planner", "/planner"],
  ["Review the outcome", "Return to Collection to compare saved analyses with later price moves. Use Evidence to see how often similar ideas worked after costs.", "Open Collection", "/collection"],
] as const;

const commands = [
  ["Ctrl / ⌘ + K", "Toggle market search"],
  ["/", "Find a symbol"],
  ["↑  ↓", "Move through results"],
  ["Enter", "Open the selected chart"],
  ["Alt + Enter", "Add to watchlist"],
  ["?", "Show shortcuts"],
  ["Esc", "Close this window"],
];

export function WorkspaceGuide({ shortcuts = false }: { shortcuts?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [title, text, action, href] = steps[step]!;
  const label = shortcuts ? "Keyboard shortcuts" : "Take a tour";
  useEffect(() => {
    if (!shortcuts) return;
    function show(event: KeyboardEvent) {
      if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
        event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable ||
        event.target.closest("input, textarea, select"))) return;
      event.preventDefault();
      dialog.current?.showModal();
    }
    window.addEventListener("keydown", show);
    return () => window.removeEventListener("keydown", show);
  }, [shortcuts]);

  return <>
    <button type="button" className={shortcuts ? "guide-link" : "button"} aria-haspopup="dialog"
      onClick={() => { setStep(0); dialog.current?.showModal(); }}>{label}</button>
    <dialog className="guide-dialog" ref={dialog} aria-label={label}>
      <div className="guide-top">
        <span>{shortcuts ? "InsightAxis" : `Workspace tour  /  ${step+1} of ${steps.length}`}</span>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {shortcuts ? <>
        <h2>Keyboard shortcuts</h2>
        <dl>{commands.map(([key, name]) => <div key={key}><dt>{name}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
      </> : <>
        <div className="guide-progress" aria-hidden="true">{steps.map(([name], i) =>
          <span key={name} data-current={i <= step} />)}</div>
        <div aria-live="polite" aria-atomic="true">
          <h2>{title}</h2><p>{text}</p>
          <Link href={href} prefetch={false} onClick={() => dialog.current?.close()}>{action}</Link>
        </div>
        <div className="guide-actions">
          <button className="button" disabled={!step} onClick={() => setStep(step-1)}>Back</button>
          <button className="button primary" onClick={() => step===steps.length-1 ? dialog.current?.close() : setStep(step+1)}>
            {step===steps.length-1 ? "Finish" : "Next"}
          </button>
        </div>
      </>}
    </dialog>
  </>;
}
