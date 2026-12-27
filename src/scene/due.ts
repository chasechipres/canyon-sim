// When to draw a shadow picture again. Drawing one takes the whole scene once more, and while someone moves, ground, trees and plants
// arrive many times a second. So what's new waits a moment for whatever comes after it. No browser or three.js here.

export class Due {
  private since = 0;
  private wait = Infinity;
  /** Something changed: draw it again once the last time was `least` seconds ago. */
  ask(least = 0) {
    this.wait = Math.min(this.wait, least);
  }
  tick(dt: number) {
    this.since += dt;
  }
  get ready(): boolean {
    return this.since >= this.wait;
  }
  done() {
    this.since = 0;
    this.wait = Infinity;
  }
}
