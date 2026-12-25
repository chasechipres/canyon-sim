// What can be simulated on the canyon, and what each simulation gives the page (shell.ts) so they all open the same way:
// one question to start with, then what's happening, then its controls one step at a time. A new one is a file like
// wildfire.ts and a line in SIMULATIONS. Its code and data are only fetched when somebody picks it.
import type { Vector3 } from "three";
import type { FirstLook } from "../map/load.ts";
import type { Subject } from "../scene/drift.ts";
import type { View } from "../scene/view.ts";

/** Something to change or look into, offered once the simulation is running, in this order and one at a time. */
export interface Step {
  id: string;
  title: string;
  /** What the button that brings it in says it will do: "Next: change the weather". */
  next: string;
  el: HTMLElement;
  tick?(): void;
  /** It was opened or closed. */
  shown?(open: boolean): void;
}

/** What a tap or a brush on the canyon does. */
export interface Hands {
  tap(at: Vector3, x: number, y: number): void;
  /** A finger or button went down anywhere on the canyon. */
  down?(): void;
  /** Whether one finger paints now, rather than moving the canyon. */
  painting?(): boolean;
  /** Where the brush is, or null off the map. `on` while painting. */
  brush?(at: Vector3 | null, on: boolean): void;
  /** A stroke is about to start. False if it can't, there or now. */
  stroke?(at: Vector3): boolean;
  /** It ended. `undo` when a second finger came down: they were moving the canyon. */
  lift?(undo: boolean): void;
}

export interface Running {
  /** What's asked first: where or how it starts. */
  place: HTMLElement;
  /** A word for what's happening, on the tab beside the steps'. */
  now: string;
  /** What happened so far, in place of the question once it has started. */
  watch: HTMLElement;
  started(): boolean;
  /** The same in a few words, for the phone's folded panel. */
  headline(): string;
  steps: Step[];
  /** Where it's happening and how far it reaches by now, in the world. The view sways slowly around it and goes back as it
   * grows, until someone moves it. */
  subject?(): Subject | null;
  /** The clock along the edge of the screen, which hides itself until there's something to play. */
  bar: HTMLElement;
  /** Anything else it lays over the canyon. */
  over: HTMLElement[];
  hands: Hands;
  /** Told what to do right now, as in "Tap where it starts". Empty for nothing. */
  hint(): string;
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
  /** Fold the phone's panel away, to see or touch the canyon. */
  clear(): void;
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
    id: "wildfire", name: "Wildfire", ask: "Simulate a wildfire", about: "Start one, watch it spread, and find out what protects homes.",
    load: async (stage) => (await import("./wildfire.ts")).wildfire(stage),
  },
  {
    id: "rain", name: "Heavy rain", ask: "Simulate heavy rain", about: "Let a storm loose, watch the creeks rise, and see which roads go under.",
    load: async (stage) => (await import("./storm.ts")).storm(stage),
  },
];
