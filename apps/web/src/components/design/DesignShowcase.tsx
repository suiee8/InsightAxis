"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { colorWithAlpha, contrastRatio, DESIGN_TOKENS } from "@/lib/design-tokens";
import { motionDisabled, setMotionDisabled, subscribeMotion } from "@/lib/motion";
import { CHART_CHROME, PALETTES, PALETTE_LEGENDS } from "@/lib/chart-engine/theme";
import type { ColorMode } from "@/lib/chart-engine/types";

const serverMotion = () => false;
const chartModes: ColorMode[] = ["mono", "classic", "brand"];
const bars = [
  { x: 45, open: 135, close: 113, high: 100, low: 149 },
  { x: 95, open: 114, close: 128, high: 104, low: 143 },
  { x: 145, open: 129, close: 100, high: 90, low: 137 },
  { x: 195, open: 101, close: 111, high: 91, low: 124 },
  { x: 245, open: 112, close: 83, high: 72, low: 123 },
  { x: 295, open: 82, close: 94, high: 74, low: 105 },
  { x: 345, open: 95, close: 65, high: 55, low: 104 },
  { x: 395, open: 64, close: 78, high: 58, low: 90 },
  { x: 445, open: 79, close: 52, high: 42, low: 87 },
  { x: 495, open: 53, close: 61, high: 43, low: 74 },
  { x: 545, open: 63, close: 38, high: 30, low: 71 },
  { x: 595, open: 39, close: 45, high: 28, low: 56 },
];

const swatches = [
  ["Canvas", DESIGN_TOKENS.colors.brand.canvas],
  ["White", DESIGN_TOKENS.colors.brand.white],
  ["Canary gold", DESIGN_TOKENS.colors.brand.accent],
  ["Accent text", DESIGN_TOKENS.colors.brand.accentText],
  ["Up", DESIGN_TOKENS.colors.semantic.up],
  ["Down", DESIGN_TOKENS.colors.semantic.down],
  ["Warning / Unvalidated", DESIGN_TOKENS.colors.semantic.warning],
  ["Info", DESIGN_TOKENS.colors.semantic.info],
] as const;

const contrastPairs = [
  { label: "White on canvas", foreground: DESIGN_TOKENS.colors.brand.white, background: DESIGN_TOKENS.colors.brand.canvas, level: "text" },
  { label: "Accent text on surface", foreground: DESIGN_TOKENS.colors.brand.accentText, background: DESIGN_TOKENS.colors.brand.surface, level: "text" },
  { label: "Up on canvas", foreground: DESIGN_TOKENS.colors.semantic.up, background: DESIGN_TOKENS.colors.brand.canvas, level: "text" },
  { label: "Down on surface", foreground: DESIGN_TOKENS.colors.semantic.down, background: DESIGN_TOKENS.colors.brand.surface, level: "text" },
  { label: "Warning on surface", foreground: DESIGN_TOKENS.colors.semantic.warning, background: DESIGN_TOKENS.colors.brand.surface, level: "text" },
  { label: "Gold UI boundary on canvas", foreground: DESIGN_TOKENS.colors.brand.accent, background: DESIGN_TOKENS.colors.brand.canvas, level: "UI" },
] as const;

function CandlePreview({ mode }: { mode: ColorMode }) {
  const palette = PALETTES[mode];
  return (
    <figure className={`chart-preview palette-${mode}`}>
      <figcaption>{mode[0]!.toUpperCase()}{mode.slice(1)} · {PALETTE_LEGENDS[mode]}</figcaption>
      <svg viewBox="0 0 640 180" role="img" aria-label={`${mode} palette candle chart; ${PALETTE_LEGENDS[mode]}`}>
        <rect width="640" height="180" fill={CHART_CHROME.background} />
        {[35, 75, 115, 155].map((y) => <line key={y} x1="0" x2="640" y1={y} y2={y} stroke={CHART_CHROME.grid} />)}
        {[80, 180, 280, 380, 480, 580].map((x) => <line key={x} y1="0" y2="180" x1={x} x2={x} stroke={CHART_CHROME.grid} />)}
        {bars.map((bar) => {
          const rising = bar.close < bar.open;
          const color = rising ? palette.up : palette.down;
          const top = Math.min(bar.open, bar.close);
          const height = Math.max(3, Math.abs(bar.close - bar.open));
          return (
            <g key={bar.x} stroke={rising ? palette.upWick : palette.downWick} fill={color}>
              <line x1={bar.x} x2={bar.x} y1={bar.high} y2={bar.low} strokeWidth="2" />
              <rect x={bar.x - 8} y={top} width="16" height={height} stroke={rising ? palette.upBorder : palette.downBorder} strokeWidth="1.5" />
            </g>
          );
        })}
        <line x1="345" x2="345" y1="0" y2="180" stroke={colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.4)} />
        <line x1="0" x2="640" y1="65" y2="65" stroke={colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.4)} />
        <circle cx="345" cy="65" r="4" fill={DESIGN_TOKENS.colors.brand.accent} />
      </svg>
      <div className="chart-preview-tooltip"><span>BTC/USDT · 1h</span><strong>50,436.13</strong><small>O 50,418.20 · H 50,460.00 · L 50,390.00</small></div>
    </figure>
  );
}

export function DesignShowcase() {
  const [tab, setTab] = useState("Overview");
  const [toggle, setToggle] = useState(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const reducedMotion = useSyncExternalStore(subscribeMotion, motionDisabled, serverMotion);

  return (
    <div className="wrap design-showcase">
      <header className="page-intro design-intro">
        <p className="kicker">Phase 21 · Canary Gold</p>
        <h1 className="page-title">Design <em>system</em></h1>
        <p>One token source for the black, white, and canary-gold interface. Live trading data and engine behavior are unchanged.</p>
        <p className="design-note">Light-theme tokens are prepared and contrast-tested, but are not shipped.</p>
      </header>

      <section className="design-section" aria-labelledby="palette-title">
        <h2 id="palette-title">Palette and contrast</h2>
        <div className="design-swatches">
          {swatches.map(([name, color]) => (
            <article className="design-swatch card" key={name}>
              <span className="swatch-color" style={{ backgroundColor: color }} aria-hidden="true" />
              <strong>{name}</strong>
              <code>{color}</code>
              <small>{contrastRatio(color, DESIGN_TOKENS.colors.brand.canvas).toFixed(2)}:1 on canvas</small>
            </article>
          ))}
        </div>
        <div className="design-contrast-pairs">
          <p>Supported contrast pairs</p>
          {contrastPairs.map(({ label, foreground, background, level }) => (
            <span key={label}>{label} <strong>{contrastRatio(foreground, background).toFixed(2)}:1</strong> · {level}</span>
          ))}
        </div>
      </section>

      <section className="design-section" aria-labelledby="type-title">
        <h2 id="type-title">Type and spacing</h2>
        <div className="design-scales">
          <div className="card design-scale">
            <h3>Type scale</h3>
            {(["xs", "sm", "base", "lg", "xl", "display"] as const).map((size) => (
              <p key={size} style={{ fontSize: DESIGN_TOKENS.type[size] }}>
                <code>{size}</code> {size === "display" ? <em>Italic serif emphasis</em> : "Sans-serif specimen"}
              </p>
            ))}
            <p className="design-numerals">0123456789.42 <small>tabular mono numerals</small></p>
          </div>
          <div className="card design-scale">
            <h3>Spacing scale</h3>
            {Object.entries(DESIGN_TOKENS.spacing).map(([name, size]) => (
              <div className="spacing-sample" key={name}><code>{name} · {size}</code><span style={{ width: size }} /></div>
            ))}
          </div>
        </div>
      </section>

      <section className="design-section" aria-labelledby="components-title">
        <h2 id="components-title">Component states</h2>
        <div className="design-components">
          <article className="card design-component">
            <h3>Navigation and status</h3>
            <nav className="mode-options design-segments" aria-label="Segmented navigation preview">
              <button type="button" aria-pressed="true">Overview</button>
              <button type="button" aria-pressed="false">Markets</button>
              <button type="button" aria-pressed="false">History</button>
            </nav>
            <span className="mast-control status-chip">Data ready</span>
            <div className="design-badges">
              <span className="badge" data-state="live"><span className="dot" aria-hidden="true" />Live</span>
              <span className="badge" data-state="delayed"><span className="dot" aria-hidden="true" />Delayed</span>
              <span className="badge" data-state="demo"><span aria-hidden="true">●</span>Demo</span>
              <span className="badge" data-state="unvalidated"><span aria-hidden="true">⚠</span>Unvalidated</span>
            </div>
          </article>

          <article className="card design-component">
            <h3>Buttons</h3>
            <div className="design-row">
              <button className="button primary" type="button">Primary</button>
              <button className="button secondary" type="button">Secondary</button>
              <button className="button ghost" type="button">Ghost</button>
              <button className="button danger" type="button">Danger</button>
              <button className="button" type="button" disabled>Disabled</button>
            </div>
            <p className="design-note">Hover, keyboard focus, active, and disabled states are styled with token colors.</p>
          </article>

          <article className="card design-component stat-card">
            <h3>Stat card and sparkline</h3>
            <strong className="stat-value">+12.84%</strong>
            <small className="stat-delta">24h change · demo specimen</small>
            <svg className="sparkline" viewBox="0 0 180 38" role="img" aria-label="Decorative rising sparkline">
              <polyline points="0,32 22,28 44,30 66,18 88,22 110,10 132,15 154,5 180,8" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </article>

          <article className="card design-component">
            <h3>Tabs, tags, and progress</h3>
            <div className="tab-list" role="tablist" aria-label="Component tab preview">
              {["Overview", "Details"].map((item) => <button key={item} id={`design-tab-${item.toLowerCase()}`} type="button" role="tab" aria-controls="design-tab-panel" aria-selected={tab === item} onClick={() => setTab(item)}>{item}</button>)}
            </div>
            <div id="design-tab-panel" role="tabpanel" aria-labelledby={`design-tab-${tab.toLowerCase()}`}>{tab} specimen content.</div>
            <div className="design-row"><span className="tag-chip">BTC/USDT <button type="button" aria-label="Remove BTC/USDT tag">×</button></span><span className="tag-chip">Paper only</span></div>
            <label className="design-progress">Replay progress <progress max={100} value={68}>68%</progress></label>
            <div className="progress-track" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={68}><span style={{ width: "68%" }} /></div>
          </article>

          <article className="card design-component">
            <h3>Inputs, select, and toggle</h3>
            <label className="design-field">Search markets<input type="search" placeholder="BTC/USDT" /></label>
            <label className="design-field">Timeframe<select defaultValue="1h"><option value="15m">15m</option><option value="1h">1h</option><option value="4h">4h</option></select></label>
            <button type="button" className="design-toggle-row" role="switch" aria-checked={toggle} onClick={() => setToggle(!toggle)}>
              Live updates <span className="toggle-switch" data-checked={toggle}><span /></span>
            </button>
          </article>

          <article className="card design-component">
            <h3>Tooltip, toast, skeleton, and empty state</h3>
            <button className="button secondary tooltip" type="button" data-tooltip="This tooltip works on hover and keyboard focus.">Hover or focus</button>
            <div className="toast" role="status">Saved to your collection.</div>
            <div className="skeleton design-skeleton" role="status" aria-label="Loading content preview" />
            <div className="empty-state"><strong>No saved analyses</strong><span>New work will appear here.</span></div>
          </article>

          <article className="card design-component">
            <h3>Dialog and status chip</h3>
            <button type="button" className="button secondary" onClick={() => dialog.current?.showModal()}>Open dialog preview</button>
            <dialog ref={dialog} aria-labelledby="dialog-title">
              <h3 id="dialog-title">Confirm action</h3>
              <p>This original dialog uses the shared panel and focus tokens.</p>
              <form method="dialog"><button className="button primary" type="submit">Close</button></form>
            </dialog>
            <span className="mast-control status-chip">API online</span>
          </article>

          <article className="card design-component">
            <h3>Sticky-header table</h3>
            <div className="ai-table-wrap design-table">
              <table className="ai-table">
                <thead><tr><th>Market</th><th>Last</th><th>Change</th></tr></thead>
                <tbody>
                  <tr><td>BTC/USDT</td><td>50,436.13</td><td>+2.42%</td></tr>
                  <tr><td>ETH/USDT</td><td>1,504.12</td><td>−0.18%</td></tr>
                  <tr><td>XAU/USDT</td><td>3,790.67</td><td>+0.31%</td></tr>
                </tbody>
              </table>
            </div>
          </article>
        </div>
      </section>

      <section className="design-section" aria-labelledby="charts-title">
        <h2 id="charts-title">Chart palettes</h2>
        <div className="design-chart-grid">{chartModes.map((mode) => <CandlePreview key={mode} mode={mode} />)}</div>
        <p className="design-note">Candles retain fill, outline, wick, and explicit up/down labels in all palettes. The plot remains flat; only the surrounding interface uses ambient depth.</p>
      </section>

      <section className="design-section" aria-labelledby="background-title">
        <h2 id="background-title">Dimensional background</h2>
        <div className="design-background-grid">
          <figure className="background-preview background-still">
            <figcaption>Still preview</figcaption>
            <svg viewBox="0 0 640 160" aria-hidden="true">
              <path d="M0 92 C120 32 220 140 340 78 S520 30 640 86" />
              <path d="M0 108 C140 52 230 150 360 92 S530 48 640 102" />
              <path d="M0 125 C130 75 250 155 380 108 S530 69 640 117" />
            </svg>
          </figure>
          <figure className="background-preview background-animated">
            <figcaption>Animated preview · capped at 30 fps</figcaption>
            <svg viewBox="0 0 640 160" aria-hidden="true">
              <g className="preview-wave">
                <path d="M0 92 C120 32 220 140 340 78 S520 30 640 86" />
                <path d="M0 108 C140 52 230 150 360 92 S530 48 640 102" />
                <path d="M0 125 C130 75 250 155 380 108 S530 69 640 117" />
              </g>
            </svg>
          </figure>
        </div>
        <div className="design-row design-motion-control">
          <button type="button" className="button secondary" aria-pressed={reducedMotion} onClick={() => setMotionDisabled(!reducedMotion)}>
            {reducedMotion ? "Motion reduced" : "Reduce motion"}
          </button>
          <span>{reducedMotion ? "Decorative motion is paused." : "Decorative motion is enabled."}</span>
        </div>
      </section>

      <section className="design-section" aria-labelledby="motion-title">
        <h2 id="motion-title">Motion catalogue</h2>
        <ul className="motion-list">
          <li>Price count-up and tick flash · 200 ms</li>
          <li>Sliding navigation indicator · 200 ms</li>
          <li>Scroll reveal · staggered up to 180 ms</li>
          <li>Skeleton shimmer · transform only</li>
          <li>Live status pulse · transform and opacity</li>
          <li>Page transition · 200 ms</li>
          <li>Button press feedback · 120 ms</li>
          <li>Ambient background · at most 30 fps</li>
        </ul>
        <p className="design-note">System reduced-motion preferences and the persisted Motion toggle both disable decorative motion.</p>
      </section>
    </div>
  );
}
