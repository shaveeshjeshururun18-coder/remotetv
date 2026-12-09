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
