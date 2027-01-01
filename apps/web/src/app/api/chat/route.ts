import { protect } from "@/server/session";
import { parseChat } from "@/server/chat";
import { apiLlm } from "@/server/analysis";
import { sameOrigin } from "@/server/guard";
import { explanation } from "@/lib/phase6";
import { sseEncode } from "@/lib/sse";

export const maxDuration = 300;
let running = 0;
async function handlePOST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ detail: "Cross-site request refused." }, { status: 403 });
  if (!req.headers.get("content-type")?.includes("application/json")) return Response.json({ detail: "Send JSON." }, { status: 415 });
  const parsed = parseChat(await req.json().catch(() => null));
  if (typeof parsed === "string") return Response.json({ detail: parsed }, { status: 422 });
  if (running >= 2) return Response.json({ detail: "Two explanations are in progress." }, { status: 429 });
  running++;
  const selection = await apiLlm().complete({ messages: [
    { role: "system", content: "Choose one historical evidence topic. Return only one exact key from gates, costs, coverage, sample. Never supply a recommendation, probability, target or confidence." },
    { role: "user", content: parsed.messages.at(-1)!.content },
  ] }).finally(() => { running--; });
  let text: string;
  try {
    text = explanation(selection.ok ? selection.message.content : "gates");
  } catch {
    return Response.json({ detail: "Unsupported explanation. Only verified research facts are available." }, { status: 422 });
  }
  return new Response(sseEncode("delta", { text }) + sseEncode("done", { issues: [] }), {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" },
  });
}
export const POST = protect(handlePOST);
