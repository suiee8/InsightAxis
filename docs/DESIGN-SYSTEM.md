# Canary Gold design system

The Phase 21 visual layer uses a near-black canvas, cool white, and bright canary
gold. It preserves the existing page content, navigation, chart behavior, and
visible status language. The design showcase is available at `/design` in local
and demo modes, declares noindex in every mode, and calls `notFound()` when
`PUBLIC_MODE` is `private-host`.

## Canonical tokens

CSS values live in `apps/web/src/app/design-tokens.css`, Tailwind v4 mappings in
`apps/web/src/app/globals.css`, and the typed export in
`apps/web/src/lib/design-tokens.ts`. The token test checks that these stay
aligned. `scripts/check-design-colors.mjs` rejects raw hex colours outside the
token sources. The generated favicon and Open Graph image use the typed tokens;
social image URLs resolve against `APP_ORIGIN` (with a localhost development
fallback).

| Role | Token |
| --- | --- |
| Canvas | `#05060A` |
| White | `#F4F6FA` |
| Canary gold | `#FFD447` |
| Accent text | `#FFE477` |
| Up | `#2EBD85` |
| Down | `#F6465D` |
| Warning / Unvalidated | `#F5B544` |
| Info | Canary gold |

Surfaces and muted colours derive from canvas and white; borders use 8% and 14%
white. The light-theme map is implemented and tested but is not shipped. Spacing
uses 4–64 px steps, radii range from 7 px controls to pill shape, and the type
scale uses sans-serif body text, italic serif emphasis, and tabular monospace
data numerals. Shared motion durations are 120, 200, and 320 ms.

The contrast tests cover supported foreground/background roles, translucent
gold composited on the canvas, interactive UI boundaries, chart roles in Mono,
Classic, and Brand palettes, and protanopia, deuteranopia, tritanopia, and
achromatopsia simulations. Normal text is checked at 4.5:1 and UI/chart
boundaries at 3:1. The unshipped light map is checked against its defined
combinations as well.

## Components and charts

The shared component styles cover segmented navigation, status chips, primary,
secondary, ghost, and danger buttons, cards, stat cards, tables, tabs, badges,
inputs, selects, toggles, tooltips, toasts, skeletons, empty states, dialogs,
tag chips, and progress bars. Focus uses a visible gold ring; hover glow is
reserved for interactive emphasis. Warning and Unvalidated badges have explicit
labels and an icon.

Chart palettes remain:

- **Mono** — the existing monochrome treatment.
- **Classic** — semantic green and red.
- **Brand** — white up candles and gold down candles.

Fill, outline, wick, and palette labels provide direction cues independently of
hue. The chart plot remains flat; tooltip and crosshair accents use the tokens.

## Background and motion

`AmbientLayer` draws three evenly spaced perspective contour ribbons using
Canvas 2D. Their gold-white strokes fade gently at the side edges over a
viewport-wide, low-intensity gold wash, with fine CSS grain/grid. The hero glow
is broad and centered; the cursor crosshair uses only fine intersecting lines,
with no radial cursor glow. Rendering is capped at 30 fps, pauses for hidden
tabs and reduced motion, and reduces detail after slow frames before freezing
as a still layer if drawing remains slow. The chart canvas is not part of this
effect.

Decorative motion uses CSS and the Web Animations API. The persisted Motion
toggle and `prefers-reduced-motion` disable decorative effects. Price and chart
updates retain their existing behavior.

## Observatory-inspired follow-up

The shared shell now uses a centered segmented navigation, and the dashboard
hero pairs the existing copy and trading action with an original inline SVG
market-orbit illustration. The supplied reference informed only broad
composition and mood; its source, logo, wording, and artwork were not reused.
Existing routes, sections, data, and backend interactions remain in place, and
the Unvalidated status remains visible.

## Verification and snapshots

`npm run e2e:design` captured the after snapshots and ran axe on 23 routes at
1440, 768, and 390 CSS pixels (69 route/viewport cases). The final run reported
zero axe violations and no horizontal overflow. Twenty-nine cases also recorded
minified React hydration error #418, so the audit exits nonzero; the count
varied between runs with live data, and that runtime behavior was not changed
in this visual-only pass. The expected 404 handling passed. The before captures
cover the 22 existing routes; `/design` is new and has no before image.

- Before: `docs/design-system/before/{1440,768,390}/`
- After and audit report: `docs/design-system/after/{1440,768,390}/` and
  `docs/design-system/after/audit-report.json`

The web test suite passed 151 tests across 21 files with bounded worker
parallelism. TypeScript, the production build, and the raw-colour lint passed.
ESLint still reports two existing unused-variable warnings in
`apps/web/src/server/phase12.ts`.

## Performance and known gaps

The 100,000-candle benchmark loaded 100,001 bars in 58.5 seconds. Pan-near
measured 35.6 FPS (p95 116.5 ms, max 450.1 ms), zoom-out 16.8 FPS (p95 150.1
ms, max 466.9 ms), and pan-far 17.1 FPS (p95 149.9 ms, max 183.4 ms).
Tick-to-pixel latency was 197.2 ms p50, 1,579.1 ms p95, and 1,957.6 ms max
(686 samples); peak reported JS heap was 196 MB. No comparable Phase 20
100,000-candle baseline is recorded, so non-regression cannot be established.

A single Lighthouse 13.7.0 run on the local Trading route, after the 100,000
bar cache had been warmed, measured desktop performance 74, TBT 371 ms, CLS
0.0238, LCP 313 ms, Speed Index 6.1 s, and interactive 12.2 s. Desktop
performance and TBT missed the targets of 92 and 150 ms; CLS passed the 0.05
target. The mobile run timed out and is incomplete: its reported performance
score of 0 is not valid for comparison; FCP was 2.3 s, LCP 11.5 s, and CLS
0.019, while TBT was unavailable. These conditions do not match the recorded
Phase 20 run, so they do not establish that the visual changes caused a
regression. No performance-parity claim is made.

For context only, the recorded Phase 20 final Lighthouse results were desktop
100 and mobile 85, TBT 4 ms and 157 ms, CLS 0.0256 and 0.0151, and LCP 260 ms
and 4,020 ms, respectively. These historical figures are not a same-condition
comparison. Phase 20's mobile score missed its target of 90, and mobile TBT
exceeded the 150 ms target.
The comparable 100,000-candle Phase 20 baseline was not recorded; older Phase 2
and Phase 8 figures are not a same-condition comparison.

To collect comparable measurements, run the production Trading preview with
the same local API and data publication described in `docs/SITE-AUDIT-2.md`,
then run `node scripts/e2e/bench.mjs 100000`. Keep the browser, viewport,
dataset, and throttling conditions unchanged when comparing results.
