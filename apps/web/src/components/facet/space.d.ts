export function createFacetSpace(options: {
  stars: HTMLCanvasElement;
  ink: HTMLCanvasElement;
  main: HTMLElement;
  motionEnabled: () => boolean;
  subscribeMotion: (change: () => void) => () => void;
}): () => void;
