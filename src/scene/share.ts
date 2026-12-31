// Long work done a bit at a time, so the picture never waits for all of it. No three.js here.

/** On while the canyon loads behind its sign and nobody can move: loading comes before the picture then. */
export const rush = { on: false };
/** How busy the page may be between two pictures then, ms: the sign turns by itself, so it's only felt as a longer wait. By eye. */
const HURRIED = 60;
/** How long a piece of work may keep a picture waiting: `ms`, or longer while nobody can move. */
export const spell = (ms: number) => (rush.on ? HURRIED : ms);

/** Goes on with a long job for about `ms`, up to where it next yields. @returns whether it's done */
export function goOn(job: Generator<void>, ms: number): boolean {
  const from = performance.now();
  while (!job.next().done) if (performance.now() - from > spell(ms)) return false;
  return true;
}

/** What there is to do for each picture, in order. When that takes long, the rest waits for the next picture and goes first there. */
export class Turns {
  private next = 0;
  private readonly spell: number;
  private readonly now: () => number;
  /** `ms`: how long a picture may wait for it. */
  constructor(ms: number, now = () => performance.now()) {
    this.spell = ms;
    this.now = now;
  }
  run(jobs: (() => void)[]) {
    const from = this.now();
    let k = this.next % jobs.length;
    do jobs[k++]();
    while (k < jobs.length && this.now() - from < spell(this.spell));
    this.next = k % jobs.length;
  }
  /** The last jobs are still waiting. */
  get behind(): boolean {
    return this.next > 0;
  }
}

/** How much of such work, ms, may go between two pictures, all of it together: half of a picture's time at 60 a second. */
const BETWEEN = 8;
/** For work that isn't tied to a picture: wait for it now and then, and pictures get drawn in between. */
export class Pauses {
  private static spent = 0;
  private static last = -Infinity;
  private static waiting: (() => void)[] = [];
  /** A picture was drawn: there's time again until the next. */
  static drawn(now = performance.now()) {
    Pauses.spent = 0;
    Pauses.last = now;
    for (const go of Pauses.waiting.splice(0)) go();
  }
  private from: number;
  private readonly spell: number;
  private readonly now: () => number;
  constructor(ms: number, now = () => performance.now()) {
    this.spell = ms;
    this.now = now;
    this.from = now();
  }
  get due(): boolean {
    return this.now() - this.from >= spell(this.spell);
  }
  /** Lets the page do what else is waiting. If there's no time left before the next picture, it waits for that, as long as they keep coming. */
  async rest(): Promise<void> {
    const now = this.now();
    Pauses.spent += now - this.from;
    if (Pauses.spent >= spell(BETWEEN) && now - Pauses.last < 100) await new Promise<void>((ok) => {
      Pauses.waiting.push(ok);
      setTimeout(ok, 100); // the page was put away
    });
    // Quicker than a timer, which browsers hold back after a few.
    const { port1, port2 } = new MessageChannel();
    await new Promise<void>((ok) => {
      port1.onmessage = () => ok();
      port2.postMessage(0);
    });
    port1.close();
    this.from = this.now();
  }
}
