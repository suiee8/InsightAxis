"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PUBLIC_MODE } from "@/lib/config";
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

  return (
    <header className="site-mast">
      <div className="site-mast-inner facet-wrap">
        <IntentLink className="facet-wordmark" href="/" aria-label="InsightAxis dashboard">
          <ProjectName />
        </IntentLink>
        <nav className="site-navigation" aria-label="Workspace">
          {sections.map(({ href, label }) => {
            const active = path === href || (href !== "/" && path.startsWith(`${href}/`));
            return <IntentLink key={href} href={href} aria-current={active ? "page" : undefined}>{label}</IntentLink>;
          })}
        </nav>
        <nav className="site-utility" aria-label="Account and services">
          <IntentLink href="/status" aria-current={path === "/status" ? "page" : undefined}>Status</IntentLink>
          {PUBLIC_MODE !== "demo" && <IntentLink href="/settings/ai" aria-current={path.startsWith("/settings/") ? "page" : undefined}>Settings</IntentLink>}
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
        <Link href="/about" prefetch={false}>About</Link>
        <Link href="/methodology" prefetch={false}>Methodology</Link>
        <Link href="/data-health" prefetch={false}>Data coverage</Link>
        {PUBLIC_MODE !== "demo" && <Link href="/alerts" prefetch={false}>Alerts</Link>}
        <Link href="/privacy" prefetch={false}>Privacy</Link>
        <Link href="/terms" prefetch={false}>Terms</Link>
        <Link href="/risk-disclaimer" prefetch={false}>Risk disclaimer</Link>
      </nav>
      <a className="footer-credit" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView Lightweight Charts™</a>
    </footer>
  );
}
