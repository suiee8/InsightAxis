import { DESIGN_TOKENS } from "@/lib/design-tokens";

export function BrandMark({ size = 26 }: { size?: number }) {
  const { accent, canvas } = DESIGN_TOKENS.colors.brand;
  return (
    <span aria-hidden="true" style={{ display: "flex", width: size, height: size, padding: size * .2,
      gap: size * .09, alignItems: "flex-end", flexShrink: 0, background: accent, borderRadius: size * .2 }}>
      {[.25, .42, .60].map(height => (
        <span key={height} style={{ width: size * .14, height: size * height, background: canvas }} />
      ))}
    </span>
  );
}

export function ProjectName() {
  return <span className="facet-wordmark-name"><BrandMark />InsightAxis</span>;
}
