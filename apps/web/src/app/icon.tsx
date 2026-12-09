import { ImageResponse } from "next/og";
import { DESIGN_TOKENS } from "@/lib/design-tokens";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  const { canvas, white, accent } = DESIGN_TOKENS.colors.brand;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 14,
        border: `2px solid ${accent}`,
        backgroundColor: canvas,
        color: white,
        fontFamily: "Arial",
        fontSize: 28,
        fontWeight: 700,
        letterSpacing: -2,
      }}
    >
      I<span style={{ color: accent }}>A</span>
    </div>,
    size,
  );
}
