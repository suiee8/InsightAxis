"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { MotionControl } from "./MotionControl";
import { StatusChip } from "./SystemStatus";
import { PUBLIC_MODE } from "@/lib/config";
import { FacetIcon } from "./facet/FacetIcon";
import { AlertBell } from "./alerts/AlertBell";
import { SearchButton } from "./search/CommandPalette";

const primary = [
  { href: "/", label: "Dashboard" },
  { href: "/atlas", label: "Atlas" },
  { href: "/collection", label: "Collection" },
];
const workspace = [
  { href: "/trading", label: "Trading" },
  { href: "/backtest", label: "Backtest" },
  { href: "/evidence", label: "Evidence" },
  { href: "/planner", label: "Planner" },
  { href: "/settings/ai", label: "AI models" },
];

export function Mast() {
  const path = usePathname();
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const active = (href: string) => (href === "/" ? path === href : path === href || path.startsWith(`${href}/`));
  const close = () => { if (menu.current) menu.current.open = false; };

  return (
    <header className="facet-mast">
      <div className="facet-mast-inner facet-wrap">
        <Link className="facet-wordmark" href="/" aria-label="InsightAxis home">
          <FacetIcon name="facet" /><span>INSIGHTAXIS</span>
        </Link>
        <nav className="facet-navigation" aria-label="Workspace">
          {primary.map(({ href, label }) => (
            <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        <div className="facet-mast-actions">
          <details className="facet-workspace-menu" ref={menu} onKeyDown={event => {
            if (event.key === "Escape" && menu.current?.open) { close(); summary.current?.focus(); }
          }}>
            <summary ref={summary} className="facet-motion-switch" data-active={workspace.some(({ href }) => active(href))}>Tools</summary>
            <div className="facet-workspace-popover">
              <nav aria-label="Market tools">
                {workspace.map(({ href, label }) => (
                  <Link key={href} href={href} onClick={close} aria-current={active(href) ? "page" : undefined}>{label}</Link>
                ))}
              </nav>
              <div className="facet-workspace-actions">
                <StatusChip />
                {PUBLIC_MODE !== "demo" && <AlertBell />}
                <SearchButton />
                {PUBLIC_MODE === "private-host" && <form action="/auth/signout" method="post"><button className="mast-control" type="submit">Sign out</button></form>}
              </div>
            </div>
          </details>
          <MotionControl />
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="facet-footer facet-wrap">
      <span className="facet-signature"><FacetIcon name="facet" />InsightAxis Observatory</span>
      <nav className="footer-links" aria-label="About and policies">
        <Link href="/about">About</Link><Link href="/methodology">Methodology</Link>
        <Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link>
        <Link href="/risk-disclaimer">Risk disclaimer</Link>
        {PUBLIC_MODE !== "private-host" && <Link href="/design">Design system</Link>}
      </nav>
      <span className="footer-notes">
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView Lightweight Charts™</a>
      </span>
    </footer>
  );
}
