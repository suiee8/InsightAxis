"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
  return (
    <header className="mast">
      <div className="mast-inner wrap-wide">
        <Link className="wordmark" href="/" aria-label="InsightAxis dashboard">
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
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer wrap-wide">
      <span className="signature">
        InsightAxis
      </span>
      <span className="footer-notes">
        <span>Market charting, strategy testing, and research.</span>
        <Link href="/atlas">Explore data sources</Link>
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
          TradingView Lightweight Charts™ © 2025 TradingView, Inc.
        </a>
      </span>
    </footer>
  );
}
