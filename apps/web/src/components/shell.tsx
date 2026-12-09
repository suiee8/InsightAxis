"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionControl } from "./MotionControl";
import { StatusChip } from "./SystemStatus";
import { PUBLIC_MODE } from "@/lib/config";
import { BrandName } from "./BrandName";
import { AlertBell } from "./alerts/AlertBell";
import { SearchButton } from "./search/CommandPalette";

const NAV = [
  { href: "/", label: "Dashboard", match: (p: string) => p === "/" },
  { href: "/trading", label: "Trading", match: (p: string) => p === "/trading" },
  { href: "/atlas", label: "Atlas", match: (p: string) => p.startsWith("/atlas") },
  { href: "/collection", label: "Collection", match: (p: string) => p.startsWith("/collection") },
  { href: "/backtest", label: "Backtest", match: (p: string) => p.startsWith("/backtest") },
  { href: "/evidence", label: "Evidence", match: (p: string) => p.startsWith("/evidence") },
  { href: "/planner", label: "Planner", match: (p: string) => p.startsWith("/planner") },
  { href: "/settings/ai", label: "AI models", match: (p: string) => p.startsWith("/settings") },
];

export function Mast() {
  const pathname = usePathname();
  return (
    <header className="mast">
      <div className="mast-inner wrap-wide">
        <Link className="wordmark" href="/" prefetch={false} aria-label="InsightAxis home">
          <BrandName />
        </Link>
        <nav className="navigation" aria-label="Workspace">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} prefetch={n.href === "/atlas" || n.href === "/trading"} aria-current={n.match(pathname) ? "page" : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="mast-actions">
          <StatusChip />
          {PUBLIC_MODE === "private-host" ? <form action="/auth/signout" method="post"><button className="mast-control" type="submit">Sign out</button></form> : null}
          {PUBLIC_MODE !== "demo" ? <AlertBell /> : null}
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
        <BrandName />
      </span>
      <MotionControl />
      <nav className="footer-links" aria-label="About and policies">
        <Link href="/about">About</Link><Link href="/methodology">Methodology</Link>
        <Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link>
        <Link href="/risk-disclaimer">Risk disclaimer</Link>
      </nav>
      <span className="footer-notes">
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView Lightweight Charts™</a>
      </span>
    </footer>
  );
}
