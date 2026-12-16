/** Runs once when the Next server starts. Starts the alert and paper loops (Node runtime only; not during `next build`). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { appMode } = await import("./server/mode");
    const mode = appMode();
    if (mode !== (process.env.NEXT_PUBLIC_APP_MODE || "local")) throw new Error("Build and server app modes differ.");
    if (mode === "demo") {
      if (["AUTH_SECRET","IA_MASTER_SECRET","IA_API_TOKEN","GOOGLE_CLIENT_SECRET","IA_API_TOKEN_FILE"]
          .some(key=>process.env[key]) || Object.keys(process.env).some(key=>key.endsWith("_API_KEY") && process.env[key]))
        throw new Error("Demo must start without private credentials.");
      return;
    }
    if (["prod","production"].includes(process.env.IA_ENV?.toLowerCase() ?? "") && mode!=="private-host")
      throw new Error("Production web requires private-host mode.");
    if (mode === "private-host") {
      const { privateConfig } = await import("./server/host-auth");
      const { apiToken } = await import("./server/token");
      const {checkDeploymentKeys}=await import("./server/deployment");
      const {secret,clientSecret}=privateConfig();
      checkDeploymentKeys(secret,apiToken(),clientSecret);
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
