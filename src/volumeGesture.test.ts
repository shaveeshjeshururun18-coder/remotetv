import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampVolumeValue,
  computeAcceleratedPointerDelta,
  computeHorizontalSliderVolume,
  computeVelocityMultiplier,
  computeVerticalSwipeVolume,
  computeGestureStepFromWheel,
  formatVolumeDeltaLabel,
  resolveSwipeAxisWithHysteresis,
} from './volumeGesture';

test('computeVerticalSwipeVolume increases volume when sliding up and decreases when sliding down', () => {
  const up = computeVerticalSwipeVolume({
    startVolume: 20,
    startY: 300,
    currentY: 220, // 80px upward
    padHeight: 160,
    fullSweepSteps: 80,
    deadzonePx: 4,
  });
  assert.equal(up.direction, 'up');
  assert.ok(up.volume > 20 && up.volume <= 100);
  assert.equal(up.delta, up.volume - 20);
  assert.equal(up.volume, 58); // (80-4)/160 * 80 = 38 -> 20 + 38 = 58

  const down = computeVerticalSwipeVolume({
    startVolume: 58,
    startY: 220,
    currentY: 280, // 60px downward
    padHeight: 160,
    fullSweepSteps: 80,
    deadzonePx: 4,
  });
  assert.equal(down.direction, 'down');
  assert.equal(down.volume, 30); // -(60-4)/160 * 80 = -28 -> 58 - 28 = 30
  assert.equal(down.delta, -28);
});

test('computeVerticalSwipeVolume respects deadzone, clamps at 0..100, and handles degenerate pad heights', () => {
  const jitter = computeVerticalSwipeVolume({
    startVolume: 42,
    startY: 200,
    currentY: 197, // 3px < 4px deadzone
    padHeight: 160,
  });
  assert.equal(jitter.direction, 'idle');
  assert.equal(jitter.volume, 42);
  assert.equal(jitter.delta, 0);

  const maxClamp = computeVerticalSwipeVolume({
    startVolume: 85,
    startY: 400,
    currentY: 100,
    padHeight: 160,
  });
  assert.equal(maxClamp.volume, 100);
  assert.equal(maxClamp.delta, 15);
  assert.equal(maxClamp.progressRatio, 1);

  const minClamp = computeVerticalSwipeVolume({
    startVolume: 10,
    startY: 100,
    currentY: 400,
    padHeight: 160,
  });
  assert.equal(minClamp.volume, 0);
  assert.equal(minClamp.delta, -10);
  assert.equal(minClamp.progressRatio, 0);

  const zeroPad = computeVerticalSwipeVolume({
    startVolume: 30,
    startY: 200,
    currentY: 120,
    padHeight: 0,
  });
  assert.ok(Number.isFinite(zeroPad.volume) && zeroPad.volume > 30);
});

test('wheel helper, clampVolumeValue, and formatVolumeDeltaLabel handle boundaries cleanly', () => {
  assert.equal(clampVolumeValue(NaN), 0);
  assert.equal(clampVolumeValue(120), 100);
  assert.equal(clampVolumeValue(-5), 0);

  assert.equal(computeGestureStepFromWheel(20, -100, 3), 23);
  assert.equal(computeGestureStepFromWheel(20, 100, 3), 17);
  assert.equal(computeGestureStepFromWheel(0, 100, 3), 0);
  assert.equal(computeGestureStepFromWheel(100, -100, 3), 100);

  assert.equal(formatVolumeDeltaLabel(12), '+12%');
  assert.equal(formatVolumeDeltaLabel(-7), '-7%');
  assert.equal(formatVolumeDeltaLabel(0), '0%');
});

test('computeHorizontalSliderVolume maps full 0..100 range smoothly with edge inset forgiveness', () => {
  // 200px wide track starting at x=100, 10px edge inset -> usable span [110..290]
  assert.equal(computeHorizontalSliderVolume({ clientX: 100, trackLeft: 100, trackWidth: 200, insetPx: 10 }), 0);
  assert.equal(computeHorizontalSliderVolume({ clientX: 110, trackLeft: 100, trackWidth: 200, insetPx: 10 }), 0);
  assert.equal(computeHorizontalSliderVolume({ clientX: 200, trackLeft: 100, trackWidth: 200, insetPx: 10 }), 50);
  assert.equal(computeHorizontalSliderVolume({ clientX: 290, trackLeft: 100, trackWidth: 200, insetPx: 10 }), 100);
  assert.equal(computeHorizontalSliderVolume({ clientX: 305, trackLeft: 100, trackWidth: 200, insetPx: 10 }), 100);
});

test('computeVelocityMultiplier keeps slow drags precise and boosts fast flicks', () => {
  assert.equal(computeVelocityMultiplier(0.1), 1);
  assert.equal(computeVelocityMultiplier(0.25), 1);
  assert.ok(computeVelocityMultiplier(0.75) > 1.2 && computeVelocityMultiplier(0.75) < 1.5);
  assert.equal(computeVelocityMultiplier(2.5), 1.65);
  assert.equal(computeVelocityMultiplier(-1.5), 1.65);
});

test('computeAcceleratedPointerDelta scales slow precision moves softly and fast moves briskly', () => {
  const zero = computeAcceleratedPointerDelta(0, 0);
  assert.deepEqual(zero, { dx: 0, dy: 0 });

  const slow = computeAcceleratedPointerDelta(2, 0, 1.35);
  const fast = computeAcceleratedPointerDelta(20, 0, 1.35);
  assert.ok(slow.dx > 2 && slow.dx < 3);
  assert.ok(fast.dx / 20 > slow.dx / 2);
});

test('resolveSwipeAxisWithHysteresis enforces threshold and clean axis selection', () => {
  assert.equal(resolveSwipeAxisWithHysteresis(12, -10, 30), null);
  assert.equal(resolveSwipeAxisWithHysteresis(36, 8, 30), 'RIGHT');
  assert.equal(resolveSwipeAxisWithHysteresis(-35, 5, 30), 'LEFT');
  assert.equal(resolveSwipeAxisWithHysteresis(6, 34, 30), 'DOWN');
  assert.equal(resolveSwipeAxisWithHysteresis(6, -34, 30), 'UP');
});

