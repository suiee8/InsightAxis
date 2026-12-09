import type { Metadata, Viewport } from "next";
import { AmbientLayer } from "@/components/AmbientLayer";
import { DemoBanner } from "@/components/SystemStatus";
import { PageAssembly } from "@/components/PageAssembly";
import { CommandPalette } from "@/components/search/CommandPalette";
import { Footer, Mast } from "@/components/shell";
import { HeroCrosshair } from "@/components/HeroCrosshair";
import { DESIGN_TOKENS } from "@/lib/design-tokens";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_ORIGIN ?? "http://localhost:3000"),
  title: { default: "InsightAxis", template: "%s — InsightAxis" },
  description:
    "InsightAxis: real-time charts and deterministic technical analysis with risk-defined, verifiable verdicts.",
  applicationName: "InsightAxis",
  openGraph: { title: "InsightAxis", siteName: "InsightAxis", type: "website" },
  robots: process.env.NEXT_PUBLIC_APP_MODE === "demo" && process.env.IA_ALLOW_DEMO_INDEXING === "true"
    ? { index: true, follow: true } : { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: DESIGN_TOKENS.colors.brand.canvas,
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <AmbientLayer />
        <HeroCrosshair />
        <div className="shell">
          <Mast />
          <DemoBanner />
          <main id="main" tabIndex={-1}>
            {children}
          </main>
          <Footer />
          <div className="sr-only" id="announce" aria-live="polite" aria-atomic="true" />
        </div>
        <PageAssembly />
        <CommandPalette />
      </body>
    </html>
  );
}
