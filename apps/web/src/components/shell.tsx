"use client";

import ShinyText from "./react-bits/ShinyText";
import { WorkspaceGuide } from "./WorkspaceGuide";
import { AccountControls } from "./AccountControls";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PUBLIC_LIVE, PUBLIC_MODE } from "@/lib/config";
import { IntentLink } from "./IntentLink";
import { ProjectName } from "./ProjectName";

const sections = [
  { href: "/", label: "Dashboard" },
  { href: "/trading", label: "Trading" },
  { href: "/atlas", label: "Markets" },
  { href: "/evidence", label: "Evidence" },
  { href: "/backtest", label: "Backtests" },
  { href: "/planner", label: "Planner" },
  { href: "/collection", label: "Collection" },
];

export function Mast() {
  const path = usePathname();
  const menu = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!PUBLIC_LIVE) return;
    // Fetch the chart between interactions, before the first Trading visit.
    const warmChart = () => { void import("./dashboard/ChartWorkspace").catch(() => undefined); };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warmChart, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warmChart, 1000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <header className="site-mast">
      <div className="site-mast-inner facet-wrap">
        <IntentLink className="facet-wordmark" href="/" aria-label="InsightAxis dashboard">
          <ProjectName />
        </IntentLink>
        <button className="compact-menu button" onClick={() => menu.current?.showModal()} aria-haspopup="dialog">Menu</button>
        <dialog className="research-sheet" ref={menu} aria-label="Workspace menu">
          <div className="sheet-actions">
            <button type="button" className="button" onClick={() => menu.current?.close()}>Close</button>
          </div>
          <nav aria-label="Workspace">
            <button className="button" onClick={() => {
              menu.current?.close();
              window.dispatchEvent(new Event("ia:search"));
            }}>Search markets</button>
            {sections.map(({ href, label }) => <Link key={href} href={href} prefetch={PUBLIC_LIVE}
              aria-current={path === href ? "page" : undefined} onClick={() => menu.current?.close()}>{label}</Link>)}
            <Link href="/status" onClick={() => menu.current?.close()}>Status</Link>
            <Link href="/settings" onClick={() => menu.current?.close()}>Settings</Link>
            {PUBLIC_MODE === "private-host" && <AccountControls />}
          </nav>
        </dialog>
        <nav className="site-navigation" aria-label="Workspace">
          <button type="button" className="market-search-launch" aria-haspopup="dialog"
            aria-keyshortcuts="Control+k Meta+k" onClick={() => window.dispatchEvent(new Event("ia:search"))}>Search <kbd>/</kbd></button>
          {sections.map(({ href, label }) => {
            const active = path === href || (href !== "/" && path.startsWith(`${href}/`));
            return <IntentLink warm key={href} href={href} aria-current={active ? "page" : undefined}>
                {active ? label : <ShinyText trigger="hover" followPointer speed={0.65}>{label}</ShinyText>}
              </IntentLink>;
          })}
        </nav>
        <nav className="site-utility" aria-label="Account and services">
          <IntentLink href="/status" aria-current={path === "/status" ? "page" : undefined}>Status</IntentLink>
          <IntentLink href="/settings" aria-current={path === "/settings" || path.startsWith("/settings/") ? "page" : undefined}>Settings</IntentLink>
          {PUBLIC_MODE === "private-host" &&
            <AccountControls />}
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="site-footer facet-wrap">
      <ProjectName />
      <nav className="footer-links" aria-label="Project and policies">
        <WorkspaceGuide shortcuts />
        <Link href="/about" prefetch={false}>About</Link>
        <Link href="/methodology" prefetch={false}>Methodology</Link>
        <Link href="/evidence#archive" prefetch={false}>Data coverage</Link>
        {PUBLIC_MODE !== "demo" && <Link href="/alerts" prefetch={false}>Alerts</Link>}
        <Link href="/privacy" prefetch={false}>Privacy</Link>
        <Link href="/terms" prefetch={false}>Terms</Link>
        <Link href="/risk-disclaimer" prefetch={false}>Risk disclaimer</Link>
      </nav>
      <a className="footer-credit" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
        TradingView Lightweight Charts™ © 2025 TradingView, Inc.
      </a>
      <a className="footer-credit" href="/licenses/lightweight-charts/LICENSE.txt">Chart license</a>
    </footer>
  );
}
