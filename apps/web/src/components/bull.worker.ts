import { loadBullScene, type BullRenderEvent, type BullRenderMessage } from "./bull-scene";

interface BullWorkerScope {
  postMessage(event: BullRenderEvent): void;
  onmessage: ((event: MessageEvent<BullRenderMessage>) => void) | null;
}

const scope = globalThis as unknown as BullWorkerScope;
const notify = (event: BullRenderEvent) => scope.postMessage(event);
let scene: Awaited<ReturnType<typeof loadBullScene>> | undefined;

scope.onmessage = ({ data }) => {
  if (data.type === "start") {
    void loadBullScene(data.canvas, data.modelUrl, new AbortController().signal, notify).then(result => {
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
