"use client";
import { DESIGN_TOKENS } from "@/lib/design-tokens";

export default function GlobalError() {
  const { canvas, white, accentText } = DESIGN_TOKENS.colors.brand;
  return <html lang="en"><body style={{ background: canvas, color: white, fontFamily: "system-ui", margin: "12vh 8vw" }}>
    <main role="alert"><strong>InsightAxis · 500</strong>
      <h1>The workspace could not open</h1>
      <p style={{color:accentText}}>Please reload the page. If the problem continues, contact your host operator.</p>
      <button style={{font:"inherit",padding:"0.75em 1.5em"}} onClick={() => location.reload()}>Reload</button>
    </main>
  </body></html>;
}
