import type { Metadata, Viewport } from "next";
import { AmbientLayer } from "@/components/AmbientLayer";
import { CommandPalette } from "@/components/search/CommandPalette";
import { Footer, Mast } from "@/components/shell";
import { MOTION_BOOT_SCRIPT } from "@/lib/motion";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "InsightAxis", template: "%s — InsightAxis" },
  description:
    "InsightAxis: real-time charts and deterministic technical analysis with risk-defined, verifiable verdicts.",
  applicationName: "InsightAxis",
  openGraph: { title: "InsightAxis", siteName: "InsightAxis", type: "website" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#000000",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The boot script sets motion classes on <html> before hydration.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: MOTION_BOOT_SCRIPT }} />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <AmbientLayer part="starfield" />
        <div className="shell">
          <Mast />
          <main id="main" tabIndex={-1}>
            {children}
          </main>
          <Footer />
          <div className="sr-only" id="announce" aria-live="polite" aria-atomic="true" />
        </div>
        <AmbientLayer part="assembly" />
        <CommandPalette />
      </body>
    </html>
  );
}
