import { protect } from "@/server/session";
import { NextResponse } from "next/server";
import { chatStream, parseChat } from "@/server/chat";
import { sameOrigin } from "@/server/guard";

export const maxDuration = 300;
/** Two chats at once: each can spend the user's provider quota. */
const MAX_RUNNING = 2;
let running = 0;

async function handlePOST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return NextResponse.json({ detail: "Send JSON." }, { status: 415 });
  const parsed = parseChat(await req.json().catch(() => null));
  if (typeof parsed === "string") return NextResponse.json({ detail: parsed }, { status: 422 });
  if (running >= MAX_RUNNING) return NextResponse.json({ detail: "Two answers are already being written. Wait for one to finish." }, { status: 429 });
  running++;
  try {
    const res = await chatStream(parsed, req.signal);
    if (!res.body) {
      running--;
      return res;
    }
    // Free the slot when the stream ends, whichever side ends it.
    const reader = res.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(ctl) {
        const { done, value } = await reader.read();
        if (done) {
          running--;
          ctl.close();
        } else ctl.enqueue(value);
      },
      cancel() {
        running--;
        return reader.cancel();
      },
    });
    return new Response(body, { status: res.status, headers: res.headers });
  } catch (e) {
    running--;
    console.error("chat failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ detail: "The chat failed unexpectedly." }, { status: 500 });
  }
}
export const POST = protect(handlePOST);
