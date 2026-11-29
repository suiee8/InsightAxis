/** Runs once when the Next server starts. Starts the alert and paper loops (Node runtime only; not during `next build`). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startAlertLoop } = await import("./server/alert-loop");
    const { startPaperLoop } = await import("./server/paper-loop");
    startAlertLoop();
    startPaperLoop();
  }
}
