// Long work done a bit at a time, so the picture never waits for all of it. No three.js here.

/** Until the next picture is due, or a moment if the page was put away. */
export const nextPicture = () => new Promise<void>((ok) => {
  requestAnimationFrame(() => ok());
  setTimeout(ok, 100);
});

/** What there is to do for each picture, in order. When that takes long, the rest waits for the next picture and goes first there. */
export class Turns {
  private next = 0;
  private readonly spell: number;
  private readonly now: () => number;
  /** `spell`: how long a picture may wait for it, ms. */
  constructor(spell: number, now = () => performance.now()) {
    this.spell = spell;
    this.now = now;
  }
  run(jobs: (() => void)[]) {
    const from = this.now();
    let k = this.next % jobs.length;
    do jobs[k++]();
    while (k < jobs.length && this.now() - from < this.spell);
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
  constructor(spell: number, now = () => performance.now()) {
    this.spell = spell;
    this.now = now;
    this.from = now();
  }
  get due(): boolean {
    return this.now() - this.from >= this.spell;
  }
  /** Lets the page do what else is waiting. If there's no time left before the next picture, it waits for that, as long as they keep coming. */
  async rest(): Promise<void> {
    const now = this.now();
    Pauses.spent += now - this.from;
    if (Pauses.spent >= BETWEEN && now - Pauses.last < 100) await new Promise<void>((ok) => {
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
