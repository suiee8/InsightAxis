import { PUBLIC_MODE } from "./config";

// Applies to app-provided downloads. Content already rendered can still be copied.
export async function authorizeExport() {
  if (PUBLIC_MODE !== "private-host") return true;
  const res = await fetch("/auth/export",{method:"POST", cache:"no-store"}).catch(()=>null);
  if (res?.ok) return true;
  window.alert("Verify your identity in Account before exporting. If access is still unavailable, contact the workspace owner.");
  return false;
}
