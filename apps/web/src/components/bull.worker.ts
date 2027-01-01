import { loadBullScene, type BullRenderEvent, type BullRenderMessage } from "./bull-scene";

interface BullWorkerScope {
  postMessage(event: BullRenderEvent): void;
  onmessage: ((event: MessageEvent<BullRenderMessage>) => void) | null;
}

const scope = globalThis as unknown as BullWorkerScope;
const notify = (event: BullRenderEvent) => scope.postMessage(event);
let scene: Awaited<ReturnType<typeof loadBullScene>> | undefined;

scope.onmessage = (event) => {
  if (event.origin && event.origin !== globalThis.location.origin) return;
  const { data } = event;
  if (data.type === "start") {
    void loadBullScene(data.canvas, new AbortController().signal, notify).then(result => {
      scene = result;
      notify("ready");
    }, () => notify("failed"));
  } else {
    try {
      scene?.draw(data.frame);
    } catch {
      notify("failed");
    }
  }
};
