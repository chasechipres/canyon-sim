import { test } from "node:test";
import assert from "node:assert/strict";
import { crossing, crossingOver } from "../src/sim/gaps.ts";

test("the chance of crossing a road matches the published examples", () => {
  const near = (is: number, was: number, off: number, what: string) => assert.ok(Math.abs(is - was) < off, `${what}: ${is.toFixed(4)}, published ${was}`);
  // Swedosh and others 2021: 31 MW/m beside trees, and 3.5 MW/m at a 7 m road.
  for (const [w, p] of [[14.8, 0.999], [20.9, 0.99], [27.2, 0.9], [32.9, 0.51], [33, 0.49]]) near(crossing(31000, w, true), p, 0.015, `${w} m`);
  near(crossing(3500, 7, true), 0.5, 0.02, "a 7 m road");
  // Brou 2022: 16 MW/m at 8 m with no trees.
  near(crossing(16000, 8, false), 0.31, 0.01, "no trees");
  near(1 - (1 - crossingOver(0.5, 10)) ** 10, 0.5, 1e-9, "ten short stretches");
});
