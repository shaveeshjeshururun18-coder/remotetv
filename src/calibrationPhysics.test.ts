import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMobileCalibrationAngle,
  normalizeAngle,
  shortestAngleDelta
} from "./calibrationPhysics.ts";

function assertAngleClose(actual: number, expected: number, tolerance = 0.5) {
  const diff = Math.abs(shortestAngleDelta(actual, expected));
  assert.ok(
    diff <= tolerance,
    `Expected angle ~${expected}° (±${tolerance}°), got ${actual.toFixed(2)}° (diff ${diff.toFixed(2)}°)`
  );
}

test("normalizeAngle and shortestAngleDelta wrap cleanly across 0/360 boundary", () => {
  assert.equal(normalizeAngle(-90), 270);
  assert.equal(normalizeAngle(450), 90);
  assert.equal(shortestAngleDelta(355, 5), 10);
  assert.equal(shortestAngleDelta(5, 355), -10);
});

test("upright portrait places red ball at top (0°)", () => {
  const angle = computeMobileCalibrationAngle({ alpha: 0, beta: 90, gamma: 0, screenAngle: 0 });
  assertAngleClose(angle, 0);
});

test("rotating phone 90° clockwise, 180° upside-down, and 90° counter-clockwise rotates ball full 360°", () => {
  const cw90 = computeMobileCalibrationAngle({ alpha: 0, beta: 0, gamma: 90, screenAngle: 0 });
  const upsideDown = computeMobileCalibrationAngle({ alpha: 0, beta: -90, gamma: 0, screenAngle: 0 });
  const ccw90 = computeMobileCalibrationAngle({ alpha: 0, beta: 0, gamma: -90, screenAngle: 0 });

  assertAngleClose(cw90, 270);
  assertAngleClose(upsideDown, 180);
  assertAngleClose(ccw90, 90);
});

test("flat phone rotated on table tracks compass yaw (alpha)", () => {
  const angle = computeMobileCalibrationAngle({ alpha: 135, beta: 2, gamma: -1, screenAngle: 0 });
  assertAngleClose(angle, 135);
});

test("landscape screen orientation compensates device axes cleanly", () => {
  // Device rotated 90° CCW into landscape-primary (screenAngle=90), world up is +X (gamma=-90)
  const angle = computeMobileCalibrationAngle({ alpha: 0, beta: 0, gamma: -90, screenAngle: 90 });
  assertAngleClose(angle, 0);
});

test("screen orientation fallback works when gyro sensors are unavailable", () => {
  const angle = computeMobileCalibrationAngle({
    alpha: null,
    beta: null,
    gamma: null,
    screenAngle: 90,
    fallbackAngle: 0
  });
  assertAngleClose(angle, 90);
});
