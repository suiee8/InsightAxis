# Interface design

The workspace uses a slate background, a blue accent, and distinct colors for rising and falling prices. Interface text and page headings share a system sans-serif stack. Quotes use tabular numerals, and chart annotations use monospace where fixed character widths aid comparison.

## Source files

| Source | Responsibility |
| --- | --- |
| [Design tokens](../apps/web/src/app/design-tokens.css) | Shared typography, spacing, surfaces, motion, and color primitives. |
| [Global styles](../apps/web/src/app/globals.css) | Base layout and common controls, chart panels, and research tables. |
| [Workspace styles](../apps/web/src/app/workspace.css) | Navigation, dashboard, market cards, trading layout, and responsive behavior. |
| [PageTitle](../apps/web/src/components/PageTitle.tsx) | Shared page heading markup. |
| [ProjectName](../apps/web/src/components/ProjectName.tsx) | Shared wordmark and mark used in navigation and metadata images. |
| [AnimatedPrice](../apps/web/src/components/AnimatedPrice.tsx) | Directional color and movement when the displayed quote changes. |

## Interactions

The masthead exposes the workspace routes directly. The layout wraps navigation and market cards on small screens. Market cards show press feedback and retain keyboard focus outlines. Chart feed status is part of the chart controls. Quote cards show the source and timestamp.

With reduced motion enabled, market prices show direction using color without movement.

## Verification

With the app running, `npm run e2e:design` checks 1440, 768, and 390 CSS pixels for page errors, accessibility violations, and horizontal overflow. It writes screenshots and a JSON report to `artifacts/workspace-audit/`. Use `IA_AUDIT_ROUTE` or `IA_AUDIT_WIDTHS` to run a subset. [Verification ledger](../PROGRESS.md#verification-ledger)
