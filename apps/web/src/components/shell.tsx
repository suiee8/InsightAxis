"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { setMotion, useMotion } from "@/lib/motion";
import { Icon, Mark } from "./icons";
import { AlertBell } from "./alerts/AlertBell";
import { SearchButton } from "./search/CommandPalette";

const NAV = [
  { href: "/", label: "Dashboard", match: (p: string) => p === "/" },
  { href: "/atlas", label: "Atlas", match: (p: string) => p.startsWith("/atlas") },
  { href: "/collection", label: "Collection", match: (p: string) => p.startsWith("/collection") },
  { href: "/backtest", label: "Backtest", match: (p: string) => p.startsWith("/backtest") },
  { href: "/settings/ai", label: "AI models", match: (p: string) => p.startsWith("/settings") },
];

export function Mast() {
  const pathname = usePathname();
  const motion = useMotion();
  return (
    <header className="mast">
      <div className="mast-inner wrap-wide">
        <Link className="wordmark" href="/" aria-label="InsightAxis dashboard">
          <Mark />
          <span>INSIGHTAXIS</span>
        </Link>
        <nav className="navigation" aria-label="Workspace">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} prefetch={n.href === "/atlas" ? false : undefined} aria-current={n.match(pathname) ? "page" : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="mast-actions">
          <AlertBell />
          <SearchButton />
          <button type="button" className="motion-switch" aria-pressed={motion} onClick={() => setMotion(!motion)}>
            <span className="when-on">
              <Icon name="wave" />
              <span>Motion on</span>
            </span>
            <span className="when-off">
              <Icon name="still" />
              <span>Motion off</span>
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer wrap-wide">
      <span className="signature">
        <Mark />
        InsightAxis
      </span>
      <span className="footer-notes">
        <span>Market data and analysis for information only; not investment advice.</span>
        <span>Stocks, FX, commodities and indices: Yahoo Finance via yfinance, delayed, personal use.</span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
          Charts by TradingView Lightweight Charts™
        </a>
      </span>
    </footer>
  );
}
