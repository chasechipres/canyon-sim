// The graphics card, asked for once before anything is drawn. WebGPU only answers in its own time, and the rest of the app doesn't wait for it.

export interface Card { device: GPUDevice; canvas: GPUTextureFormat }
let card: Card | null = null;

/** Why there's no WebGPU here, in words for the person looking. */
export class NoWebGpu extends Error {}

export async function start(): Promise<Card> {
  if (card) return card;
  if (!navigator.gpu) throw new NoWebGpu("This browser doesn't have WebGPU yet.");
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new NoWebGpu("This device's graphics don't work with WebGPU yet.");
  const device = await adapter.requestDevice({ label: "canyon" });
  return (card = { device, canvas: navigator.gpu.getPreferredCanvasFormat() });
}
export function theCard(): Card {
  if (!card) throw new Error("the graphics card hasn't been asked for yet");
  return card;
}
