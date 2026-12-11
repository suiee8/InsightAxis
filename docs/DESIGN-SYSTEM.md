# Interface design

The shared workspace uses a black starfield, mint accents, and distinct colors for rising and falling prices. Page headings combine Bricolage Grotesque with italic Latin Modern Roman. Technical values use tabular numerals and compact labels.

## Source files

| Source | Responsibility |
| --- | --- |
| [Design tokens](../apps/web/src/app/design-tokens.css) | Shared typography, spacing, surfaces, motion, and color primitives. |
| [Global styles](../apps/web/src/app/globals.css) | Base layout and common controls, chart panels, and research tables. |
| [Workspace styles](../apps/web/src/app/workspace.css) | Navigation, dashboard, market cards, trading layout, and responsive behavior. |
| [PageTitle](../apps/web/src/components/PageTitle.tsx) and [Starfield](../apps/web/src/components/Starfield.tsx) | Shared two-font titles, the decorative background, and page entrances. |
| [BullStage](../apps/web/src/components/BullStage.tsx) | Dashboard sculpture that starts in 3D on supported browsers, with an image fallback. |
| [AnimatedPrice](../apps/web/src/components/AnimatedPrice.tsx) | Directional color and movement when the displayed quote changes. |

## Interactions

The masthead exposes the workspace routes directly. The layout wraps navigation and market cards on small screens. Market cards show press feedback and retain keyboard focus outlines. Chart feed status is part of the chart controls. Quote cards show the source and timestamp.

The site follows the device's reduced-motion preference. The starfield remains still, title particles are skipped, and market price changes use color without movement. The 3D bull remains available with reduced automatic movement.

## Verification

With the app running, `npm run e2e:design` checks 1440, 768, and 390 CSS pixels for page errors, accessibility violations, and horizontal overflow. It writes screenshots and a JSON report to `artifacts/workspace-audit/`. Use `IA_AUDIT_ROUTE` or `IA_AUDIT_WIDTHS` to run a subset. [Verification ledger](../PROGRESS.md#verification-ledger)
