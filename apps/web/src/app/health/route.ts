import { appMode } from "@/server/mode";
export function GET() {
  return Response.json({ status: "ok", mode: appMode() }, { headers: { "cache-control": "no-store" } });
}
