import { ImageResponse } from "next/og";
import { BrandMark } from "@/components/ProjectName";
import { DESIGN_TOKENS } from "@/lib/design-tokens";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "InsightAxis market research workspace";

export default function OpenGraphImage() {
  const { canvas, white, muted, border } = DESIGN_TOKENS.colors.brand;
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%",
      justifyContent: "space-between", padding: 84, background: canvas, color: white }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 36, fontWeight: 700 }}>
        <BrandMark size={52} />
        InsightAxis
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 18, borderTop: `1px solid ${border}`, paddingTop: 36 }}>
        <div style={{ fontSize: 72, fontWeight: 700, letterSpacing: -3 }}>Market research</div>
        <div style={{ color: muted, fontSize: 32 }}>Real-time quotes, technical analysis, and paper trading</div>
      </div>
    </div>,
    size,
  );
}
