export type SwipeDirection = 'idle' | 'up' | 'down';

export interface VerticalSwipeInput {
  startVolume: number;
  startY: number;
  currentY: number;
  padHeight: number;
  /** Volume steps traversed when swiping across the full pad height (default: 72). */
  fullSweepSteps?: number;
  /** Deadzone in pixels before volume begins changing (default: 4). */
  deadzonePx?: number;
}

export interface VerticalSwipeResult {
  volume: number;
  delta: number;
  direction: SwipeDirection;
  progressRatio: number;
}

export function clampVolumeValue(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Pure vertical swipe-to-volume calculation:
 * - Sliding UP (currentY < startY) increases volume.
 * - Sliding DOWN (currentY > startY) decreases volume.
 * - Small accidental taps inside deadzonePx do not alter volume.
 */
export function computeVerticalSwipeVolume(input: VerticalSwipeInput): VerticalSwipeResult {
  const safeStartVol = clampVolumeValue(input.startVolume);
  const safeHeight = Number.isFinite(input.padHeight) && input.padHeight > 16 ? input.padHeight : 160;
  const fullSweep =
    typeof input.fullSweepSteps === 'number' && Number.isFinite(input.fullSweepSteps) && input.fullSweepSteps > 0
      ? input.fullSweepSteps
      : 72;
  const deadzone =
    typeof input.deadzonePx === 'number' && Number.isFinite(input.deadzonePx) && input.deadzonePx >= 0
      ? input.deadzonePx
      : 4;

  const rawUpwardPx = input.startY - input.currentY; // positive when sliding UP
  const absPx = Math.abs(rawUpwardPx);

  if (!Number.isFinite(rawUpwardPx) || absPx < deadzone) {
    return {
      volume: safeStartVol,
      delta: 0,
      direction: 'idle',
      progressRatio: safeStartVol / 100,
    };
  }

  const effectivePx = Math.sign(rawUpwardPx) * (absPx - deadzone);
  const rawStepDelta = Math.round((effectivePx / safeHeight) * fullSweep);
  const nextVolume = clampVolumeValue(safeStartVol + rawStepDelta);
  const appliedDelta = nextVolume - safeStartVol;
  const direction: SwipeDirection = rawUpwardPx > 0 ? 'up' : 'down';

  return {
    volume: nextVolume,
    delta: appliedDelta,
    direction,
    progressRatio: nextVolume / 100,
  };
}

export function computeGestureStepFromWheel(currentVolume: number, deltaY: number, step = 2): number {
  const safeVol = clampVolumeValue(currentVolume);
  if (!Number.isFinite(deltaY) || deltaY === 0) return safeVol;
  const safeStep = Number.isFinite(step) && step > 0 ? step : 2;
  return clampVolumeValue(safeVol + (deltaY < 0 ? safeStep : -safeStep));
}

export function formatVolumeDeltaLabel(delta: number): string {
  if (!Number.isFinite(delta) || delta === 0) return '0%';
  const rounded = Math.round(delta);
  return rounded > 0 ? `+${rounded}%` : `${rounded}%`;
}

export interface HorizontalSliderInput {
  clientX: number;
  trackLeft: number;
  trackWidth: number;
  insetPx?: number;
}

/**
 * Maps a horizontal touch/pointer position along a volume slider track to 0..100%.
 * Uses an edge inset so users easily reach 0% and 100% without hitting adjacent buttons.
 */
export function computeHorizontalSliderVolume(input: HorizontalSliderInput): number {
  const width = Number.isFinite(input.trackWidth) && input.trackWidth > 0 ? input.trackWidth : 100;
  const inset =
    typeof input.insetPx === 'number' && Number.isFinite(input.insetPx) && input.insetPx >= 0
      ? Math.min(input.insetPx, width * 0.25)
      : Math.min(10, width * 0.08);
  const usable = Math.max(1, width - inset * 2);
  const ratio = (input.clientX - (input.trackLeft + inset)) / usable;
  return clampVolumeValue(ratio * 100);
}

/**
 * Velocity-aware swipe multiplier for natural volume control:
 * - Slow/deliberate thumb drag (< 0.25 px/ms) stays at 1.0x for fine 1% precision.
 * - Brisk flick (0.25..1.2+ px/ms) smoothly scales up to 1.65x so full sweeps feel effortless.
 */
export function computeVelocityMultiplier(velocityPxPerMs: number): number {
  const v = Number.isFinite(velocityPxPerMs) ? Math.abs(velocityPxPerMs) : 0;
  if (v <= 0.25) return 1;
  const t = Math.min(1, (v - 0.25) / 0.95);
  return Number((1 + t * 0.65).toFixed(3));
}

/**
 * Smooth nonlinear pointer acceleration for Smart TV cursor tracking:
 * - Tiny slow movements stay precise for small TV UI buttons.
 * - Fast glides accelerate smoothly across 1080p/4K screens.
 */
export function computeAcceleratedPointerDelta(
  dx: number,
  dy: number,
  baseScale = 1.35
): { dx: number; dy: number } {
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  const mag = Math.hypot(safeDx, safeDy);
  if (mag === 0) return { dx: 0, dy: 0 };
  const accel = mag < 4 ? 0.9 : Math.min(2.15, 0.95 + Math.pow(mag - 4, 0.65) * 0.24);
  const factor = baseScale * accel;
  return {
    dx: safeDx * factor,
    dy: safeDy * factor,
  };
}

/**
 * Resolves a directional swipe gesture with axis hysteresis so slight diagonal thumb drift
 * does not cause accidental opposite-axis jumps.
 */
export function resolveSwipeAxisWithHysteresis(
  accX: number,
  accY: number,
  thresholdPx = 30
): 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' | null {
  const absX = Math.abs(accX);
  const absY = Math.abs(accY);
  if (absX < thresholdPx && absY < thresholdPx) return null;
  if (absX >= absY * 1.15) {
    return accX > 0 ? 'RIGHT' : 'LEFT';
  }
  if (absY >= absX * 1.15) {
    return accY > 0 ? 'DOWN' : 'UP';
  }
  // Near-diagonal tiebreak favors the slightly stronger axis
  if (absX >= absY) {
    return accX > 0 ? 'RIGHT' : 'LEFT';
  }
  return accY > 0 ? 'DOWN' : 'UP';
}

