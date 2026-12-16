/** Runs once when the Next server starts. Starts the alert and paper loops (Node runtime only; not during `next build`). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { appMode } = await import("./server/mode");
    const mode = appMode();
    if (mode !== (process.env.NEXT_PUBLIC_APP_MODE || "local")) throw new Error("Build and server app modes differ.");
    if (mode === "demo") return;
    if (mode === "private-host") {
      const { privateConfig } = await import("./server/host-auth");
      const { apiToken } = await import("./server/token");
      privateConfig();
      if ((apiToken()?.length ?? 0) < 32) throw new Error("Private host needs a strong internal API token.");
    }
    const { startAlertLoop } = await import("./server/alert-loop");
    const { startPaperLoop, startShadowLoop } = await import("./server/paper-loop");
    const { startQuantLoop } = await import("./server/quant-loop");
    const { identity } = await import("./server/token");
    identity.run("worker", () => {
      startAlertLoop();
      startPaperLoop();
      startShadowLoop();
      startQuantLoop();
    });
  }
}
