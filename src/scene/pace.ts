// Whether drawing keeps up: when to give up some sharpness, and when to try for it again. No browser or three.js here.

/** A picture that takes longer than this, s, is late: under 25 a second. Where the screen has dots to spare, under 48 already is. */
const LATE = 0.04, SPARE = 1 / 48;

/** Names of drawing done by the processor, in place of a graphics card: Chrome's, Linux's and Windows'. */
export const soft = (name: string) => /swiftshader|llvmpipe|softpipe|software|basic render|\bwarp\b/i.test(name);

export class Pace {
  private slow = 0;
  private good = 0;
  /** Seconds without a late picture before trying again. Twice as long after every time it fell behind, up to five minutes, so a
   * computer that can't keep up isn't asked over and over. Estimates. */
  private wait = 5;
  /** The usual time of a picture lately, s, and what it was before giving up dots to spare, until it's clear whether that helped. */
  private usual = 0;
  private trial: { was: number; left: number } | null = null;
  /** Seconds not to try that again, and how long that will be next time. Some screens ask for only 30 pictures a second whatever's drawn,
   * like a phone's saving power. */
  private useless = 0;
  private pause = 300;

  /** Once a picture: -1 for a step down, after a second or so of late ones, 1 for a step back up, else 0.
   * @param spare whether the picture has dots to spare: a step down would hardly show */
  turn(dt: number, spare = false): -1 | 0 | 1 {
    this.useless = Math.max(0, this.useless - dt);
    if (dt < 0.1) this.usual += (dt - this.usual) * Math.min(1, 4 * dt);
    const { trial } = this;
    if (trial && (trial.left -= dt) < 0) {
      this.trial = null;
      if (this.usual > 0.9 * trial.was) {
        this.useless = this.pause;
        this.pause *= 3;
        this.slow = this.good = 0;
        return 1;
      }
    }
    const easy = spare && !this.useless && !this.trial;
    this.slow = dt > (easy ? SPARE : LATE) ? this.slow + dt : Math.max(0, this.slow - 2 * dt);
    this.good = this.slow ? 0 : this.good + dt;
    if (this.slow >= 1.2) {
      this.slow = 0;
      this.wait = Math.min(300, 2 * this.wait);
      this.trial = easy && dt <= LATE ? { was: this.usual, left: 2 } : null;
      return -1;
    }
    if (this.good < this.wait) return 0;
    this.good = 0;
    return 1;
  }
}
