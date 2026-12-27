// Long work done a bit at a time, so the picture never waits for all of it. No three.js here.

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

/** For work that isn't tied to a picture: wait for it now and then, and pictures get drawn in between. */
export class Pauses {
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
  /** Lets the page do what else is waiting. Quicker than a timer, which browsers hold back after a few. */
  async rest(): Promise<void> {
    const { port1, port2 } = new MessageChannel();
    await new Promise<void>((ok) => {
      port1.onmessage = () => ok();
      port2.postMessage(0);
    });
    port1.close();
    this.from = this.now();
  }
}
