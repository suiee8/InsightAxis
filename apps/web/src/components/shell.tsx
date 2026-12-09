"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { MotionControl } from "./MotionControl";
import { StatusChip } from "./SystemStatus";
import { PUBLIC_MODE } from "@/lib/config";
import { motionDisabled, subscribeMotion } from "@/lib/motion";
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
  const navRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const currentTransform = useRef<string | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (!nav || !indicator) return;

    let animation: Animation | null = null;
    const position = (animate: boolean) => {
      const active = nav.querySelector<HTMLAnchorElement>('[aria-current="page"]');
      if (!active) return;
      const navBounds = nav.getBoundingClientRect();
      const activeBounds = active.getBoundingClientRect();
      if (!navBounds.width) return;
      const next = `translate(${activeBounds.left - navBounds.left}px, ${activeBounds.top - navBounds.top}px) scaleX(${activeBounds.width / navBounds.width})`;
      if (next === currentTransform.current) return;
      animation?.cancel();
      if (animate && currentTransform.current && !motionDisabled()) {
        animation = indicator.animate(
          [{ transform: currentTransform.current }, { transform: next }],
          { duration: 200, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
        );
      } else {
        indicator.style.transform = next;
      }
      indicator.style.height = `${activeBounds.height}px`;
      currentTransform.current = next;
    };

    position(Boolean(currentTransform.current));
    const resizeObserver = new ResizeObserver(() => position(false));
    resizeObserver.observe(nav);
    nav.querySelectorAll("a").forEach((link) => resizeObserver.observe(link));
    const onMotionChange = () => {
      if (!motionDisabled()) return;
      animation?.cancel();
      animation = null;
      if (currentTransform.current) indicator.style.transform = currentTransform.current;
    };
    const unsubscribeMotion = subscribeMotion(onMotionChange);
    return () => {
      animation?.cancel();
      resizeObserver.disconnect();
      unsubscribeMotion();
    };
  }, [pathname]);

  return (
    <header className="mast">
      <div className="mast-inner wrap-wide">
        <Link className="wordmark" href="/" prefetch={false} aria-label="InsightAxis home">
          <BrandName />
        </Link>
        <nav ref={navRef} className="navigation" aria-label="Workspace">
          <span ref={indicatorRef} className="nav-indicator" aria-hidden="true" />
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
        {PUBLIC_MODE !== "private-host" ? <Link href="/design">Design system</Link> : null}
      </nav>
      <span className="footer-notes">
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">Charts by TradingView Lightweight Charts™</a>
      </span>
    </footer>
  );
}
