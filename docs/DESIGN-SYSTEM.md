# Current design system

The active interface uses a monochrome Crystal Observatory treatment. The Dashboard presents an interactive specimen stage and market summaries. Atlas combines the specimen archive with the market atlas and retains the existing `BullStage` visualization. Trading, Evidence, Collection, Backtest, and the other workspace routes remain available.

## Styles and tokens

`apps/web/src/app/layout.tsx` imports `facet.css` and `globals.css`; `globals.css` imports `design-tokens.css`. The Atlas route also imports `atlas.css`. Unused template and ambient-wave stylesheets have been removed so the active sources are unambiguous.

The shared tokens use a black canvas, white text, silver accents, semantic green/red for up/down values, and a separate warning color. Typography combines Arial, italic LM Roman for display emphasis, and monospace for technical labels. Shared spacing, radii, focus, and motion values are defined in `design-tokens.css`; chart palettes remain owned by the charting components.

## Layout and motion

The shared shell provides the masthead, navigation, workspace controls, and footer. The Dashboard and Atlas use the namespaced `facet-*` styles. Atlas keeps the six-form specimen archive and the existing market view, including `BullStage`; other routes keep their current application-specific layouts and behavior.

`FacetMotion` renders decorative canvases without changing server-rendered markup during initial hydration. Its drawing runtime starts after the page load and two animation frames. Motion is on by default and has no in-app toggle; the system reduced-motion preference is respected. Route changes use a lightweight fade/slide instead of rerunning particle assembly, avoiding expensive canvas work during navigation. This decorative layer does not replace the chart renderer or market data behavior.

Browser extensions can add attributes such as `bis_skin_checked` to the document before React hydrates. Those attributes are injected by the browser environment and are not emitted by the application; when diagnosing hydration output, verify in a clean browser profile with extensions disabled.

## Verification and historical records

Run the web workspace's lint, typecheck, and test scripts after changing the interface. Release-wide accessibility, performance, and route audit evidence is retained in [the Phase 20 audit](SITE-AUDIT-2.md); it is a historical baseline rather than a post-redesign performance claim. Earlier design experiments and phase reports remain in the repository for provenance and are not descriptions of the active interface.
