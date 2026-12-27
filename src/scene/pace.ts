// Whether drawing keeps up: when to give up some sharpness, and when to try for it again. No browser or three.js here.

/** A picture that takes longer than this, s, is late: under 25 a second. */
const LATE = 0.04;

export class Pace {
  private slow = 0;
  private good = 0;
  /** Seconds without a late picture before trying again. Twice as long after every time it fell behind, up to five minutes, so a
   * computer that can't keep up isn't asked over and over. Estimates. */
  private wait = 5;

  /** Once a picture: -1 for a step down, after a second or so of late ones, 1 for a step back up, else 0. */
  turn(dt: number): -1 | 0 | 1 {
    this.slow = dt > LATE ? this.slow + dt : Math.max(0, this.slow - 2 * dt);
    this.good = this.slow ? 0 : this.good + dt;
    if (this.slow >= 1.2) {
      this.slow = 0;
      this.wait = Math.min(300, 2 * this.wait);
      return -1;
    }
    if (this.good < this.wait) return 0;
    this.good = 0;
    return 1;
  }
}
