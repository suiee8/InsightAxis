import { ImageResponse } from "next/og";
import { DESIGN_TOKENS } from "@/lib/design-tokens";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "InsightAxis — Canary Gold design system";

export default function OpenGraphImage() {
  const { canvas, white, accent, accentText } = DESIGN_TOKENS.colors.brand;
  return new ImageResponse(
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "80px 96px",
        overflow: "hidden",
        backgroundColor: canvas,
        color: white,
        fontFamily: "Arial",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: "0 0 0 38%",
          display: "flex",
          background: `radial-gradient(ellipse at 60% 48%, ${accent}55, transparent 70%)`,
        }}
      />
      <svg
        viewBox="0 0 1200 360"
        style={{ position: "absolute", right: 0, top: 125, width: 900, height: 360 }}
      >
        <path d="M0 180 C180 60 300 290 470 160 S760 50 900 170" fill="none" stroke={accentText} strokeOpacity=".8" strokeWidth="2" />
        <path d="M0 210 C180 90 300 320 470 190 S760 80 900 200" fill="none" stroke={accent} strokeOpacity=".55" strokeWidth="1.5" />
        <path d="M0 240 C180 120 300 350 470 220 S760 110 900 230" fill="none" stroke={accent} strokeOpacity=".35" strokeWidth="1" />
      </svg>
      <div style={{ position: "relative", display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", fontSize: 66, fontWeight: 700, letterSpacing: -3 }}>
          Insight<span style={{ color: accent }}>Axis</span>
        </div>
        <div style={{ color: accentText, fontSize: 30, letterSpacing: 7, textTransform: "uppercase" }}>
          Research · Charts · Risk
        </div>
        <div style={{ maxWidth: 700, color: white, fontSize: 23, opacity: 0.78 }}>
          Real-time charts and deterministic technical analysis with verifiable verdicts.
        </div>
      </div>
    </div>,
    size,
  );
}
