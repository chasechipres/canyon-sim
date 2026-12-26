// What can be simulated on the canyon, and what each simulation gives the page (shell.ts) so they all open the same way: one
// small card to set it up, one button to begin, then the canyon with a few numbers and a clock over it. A new one is a file like
// wildfire.ts and a line in SIMULATIONS. Its code and data are only fetched when somebody picks it.
import type { Vector3 } from "three";
import type { FirstLook } from "../map/load.ts";
import type { Subject } from "../scene/drift.ts";
import type { View } from "../scene/view.ts";

/** What a tap on the canyon does. */
export interface Hands {
  tap(at: Vector3, x: number, y: number): void;
  /** A finger or button went down anywhere on the canyon. */
  down?(): void;
}

/** A round button at the top while it runs, and what opens under it. For the one or two choices that can't wait until next time. */
export interface Tool {
  id: string;
  label: string;
  el: HTMLElement;
}

export interface Running {
  /** What there is to choose before it begins. As little as possible, with everything already chosen. */
  setup: HTMLElement;
  /** The words on the button that begins it, and what that does. */
  go: string;
  start(): Promise<void>;
  started(): boolean;
  /** What matters most while it runs, in a few big words over the canyon. */
  tally: HTMLElement;
  /** Back to the card, with the same choices. */
  again(): void;
  tools: Tool[];
  /** Where it's happening and how far it reaches by now, in the world. The view sways slowly around it and goes back as it
   * grows, until someone moves it. */
  subject?(): Subject | null;
  /** The clock along the edge of the screen, which hides itself until there's something to play. */
  bar: HTMLElement;
  /** Anything else it lays over the canyon. */
  over: HTMLElement[];
  hands: Hands;
  key?(e: KeyboardEvent): void;
  /** It's on the page: just loaded, or opened again after it was closed. */
  begin(): void;
  /** Every picture, before it's drawn. */
  tick(dt: number): void;
  /** Leave the canyon as it was found. */
  close(): void;
}

/** What a simulation can use of the page. */
export interface Stage {
  first: FirstLook;
  view: View;
  /** Say something for a moment. */
  say(text: string, seconds?: number): void;
  /** Something changed that the page shows. */
  changed(): void;
  /** The part of the screen with nothing over it: left, top, right, bottom. */
  free(): [number, number, number, number];
}

export interface Simulation {
  id: string;
  name: string;
  /** The button on the first screen. */
  ask: string;
  /** One line about it, once there's more than one to pick from. */
  about: string;
  load(stage: Stage): Promise<Running>;
}

export const SIMULATIONS: Simulation[] = [
  {
    id: "wildfire", name: "Wildfire", ask: "Simulate a wildfire", about: "Start one, then watch it spread.",
    load: async (stage) => (await import("./wildfire.ts")).wildfire(stage),
  },
  {
    id: "rain", name: "Heavy rain", ask: "Simulate heavy rain", about: "Let a storm loose, watch the creeks rise, and see which roads go under.",
    load: async (stage) => (await import("./storm.ts")).storm(stage),
  },
];
