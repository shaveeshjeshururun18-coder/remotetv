import test from "node:test";
import assert from "node:assert/strict";
import {
  computeJogWheelStep,
  computeScrollWheelRidgeOffset,
  nextJogWheelMode,
  shortestWheelAngleDelta,
} from "./jogWheel.ts";

test("shortestWheelAngleDelta handles 0/360 wrap-around cleanly", () => {
  assert.equal(shortestWheelAngleDelta(355, 5), 10);
  assert.equal(shortestWheelAngleDelta(5, 355), -10);
  assert.equal(shortestWheelAngleDelta(90, 120), 30);
});

test("computeJogWheelStep emits scrub, volume, and scroll commands across thresholds", () => {
  // Below threshold accumulates without firing
  const sub = computeJogWheelStep(0, 10, 0, "scrub");
  assert.equal(sub.steps, 0);
  assert.equal(sub.command, null);
  assert.equal(sub.remainderDeg, 10);

  // Crossing threshold clockwise in scrub mode emits FASTFORWARD +10s
  const cwScrub = computeJogWheelStep(10, 28, sub.remainderDeg, "scrub");
  assert.equal(cwScrub.steps, 1);
  assert.equal(cwScrub.direction, "cw");
  assert.equal(cwScrub.command, "FASTFORWARD");
  assert.equal(cwScrub.hudLabel, "+10s");
  assert.equal(cwScrub.remainderDeg, 4);

  // Counter-clockwise wrap across 0° in scrub mode emits REWIND −10s
  const ccwScrub = computeJogWheelStep(5, 335, 0, "scrub");
  assert.equal(ccwScrub.steps, 1);
  assert.equal(ccwScrub.direction, "ccw");
  assert.equal(ccwScrub.command, "REWIND");
  assert.equal(ccwScrub.hudLabel, "−10s");

  // Volume mode uses finer 12° step
  const cwVol = computeJogWheelStep(0, 26, 0, "volume");
  assert.equal(cwVol.steps, 2);
  assert.equal(cwVol.command, "VOLUMEUP");
  assert.equal(cwVol.hudLabel, "Vol +2");

  // Scroll mode maps CW -> DOWN and CCW -> UP
  const cwScroll = computeJogWheelStep(0, 25, 0, "scroll");
  assert.equal(cwScroll.command, "DOWN");
  assert.equal(cwScroll.hudLabel, "Scroll ↓");

  const ccwScroll = computeJogWheelStep(25, 0, 0, "scroll");
  assert.equal(ccwScroll.command, "UP");
  assert.equal(ccwScroll.hudLabel, "Scroll ↑");
});

test("nextJogWheelMode cycles scrub -> volume -> scroll -> scrub and scroll ridge offset wraps cleanly", () => {
  assert.equal(nextJogWheelMode("scrub"), "volume");
  assert.equal(nextJogWheelMode("volume"), "scroll");
  assert.equal(nextJogWheelMode("scroll"), "scrub");

  const up = computeScrollWheelRidgeOffset(0, -100, 5);
  assert.ok(up > 0 && up < 5);
  const down = computeScrollWheelRidgeOffset(0, 100, 5);
  assert.ok(down > 0 && down < 5);
});
