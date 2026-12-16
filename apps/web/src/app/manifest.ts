import type { MetadataRoute } from "next";
import { DESIGN_TOKENS } from "@/lib/design-tokens";

export default function manifest(): MetadataRoute.Manifest {
  const { canvas } = DESIGN_TOKENS.colors.brand;
  return {
    name: "InsightAxis",
    short_name: "InsightAxis",
    description: "Market charts, technical analysis and paper trade reviews.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: canvas,
    background_color: canvas,
    icons: [192,512].map(size => ({
      src: `/app-${size}.png`, type: "image/png", sizes: `${size}x${size}`,
    })),
  };
}
