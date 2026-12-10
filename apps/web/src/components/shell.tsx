"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PUBLIC_MODE } from "@/lib/config";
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

  return (
    <header className="site-mast">
      <div className="site-mast-inner facet-wrap">
        <Link className="facet-wordmark" href="/" aria-label="InsightAxis dashboard">
          <ProjectName />
        </Link>
        <nav className="site-navigation" aria-label="Workspace">
          {sections.map(({ href, label }) => {
            const active = path === href || (href !== "/" && path.startsWith(`${href}/`));
            return <Link key={href} href={href} aria-current={active ? "page" : undefined}>{label}</Link>;
          })}
        </nav>
        <nav className="site-utility" aria-label="Account and services">
          <Link href="/status" aria-current={path === "/status" ? "page" : undefined}>Status</Link>
          {PUBLIC_MODE !== "demo" && <Link href="/settings/ai" aria-current={path.startsWith("/settings/") ? "page" : undefined}>Settings</Link>}
          {PUBLIC_MODE === "private-host" &&
            <form action="/auth/signout" method="post"><button type="submit">Sign out</button></form>}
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
        <Link href="/about">About</Link>
        <Link href="/methodology">Methodology</Link>
        <Link href="/data-health">Data coverage</Link>
        {PUBLIC_MODE !== "demo" && <Link href="/alerts">Alerts</Link>}
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/risk-disclaimer">Risk disclaimer</Link>
      </nav>
      <a className="footer-credit" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView Lightweight Charts™</a>
    </footer>
  );
}
