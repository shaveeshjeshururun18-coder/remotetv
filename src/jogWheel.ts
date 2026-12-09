export type JogWheelMode = "scrub" | "volume" | "scroll";

export interface JogWheelStepResult {
  steps: number;
  direction: "cw" | "ccw" | null;
  remainderDeg: number;
  command: string | null;
  hudLabel: string | null;
}

export const JOG_WHEEL_MODES: readonly JogWheelMode[] = ["scrub", "volume", "scroll"];

export const JOG_WHEEL_THRESHOLDS: Record<JogWheelMode, number> = {
  scrub: 24,
  volume: 12,
  scroll: 22,
};

export function normalizeWheelAngle(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

export function shortestWheelAngleDelta(fromDeg: number, toDeg: number): number {
  const from = normalizeWheelAngle(fromDeg);
  const to = normalizeWheelAngle(toDeg);
  return ((to - from + 540) % 360) - 180;
}

export function nextJogWheelMode(current: JogWheelMode): JogWheelMode {
  const idx = JOG_WHEEL_MODES.indexOf(current);
  return JOG_WHEEL_MODES[(idx + 1 + JOG_WHEEL_MODES.length) % JOG_WHEEL_MODES.length];
}

export function computeJogWheelStep(
  prevAngleDeg: number,
  nextAngleDeg: number,
  accumulatedDeg: number,
  mode: JogWheelMode,
  thresholdDeg: number = JOG_WHEEL_THRESHOLDS[mode]
): JogWheelStepResult {
  const safeThreshold = Number.isFinite(thresholdDeg) && thresholdDeg > 0 ? thresholdDeg : 20;
  const delta = shortestWheelAngleDelta(prevAngleDeg, nextAngleDeg);
  const total = (Number.isFinite(accumulatedDeg) ? accumulatedDeg : 0) + delta;

  if (Math.abs(total) < safeThreshold) {
    return {
      steps: 0,
      direction: null,
      remainderDeg: total,
      command: null,
      hudLabel: null,
    };
  }

  const direction: "cw" | "ccw" = total > 0 ? "cw" : "ccw";
  const steps = Math.floor(Math.abs(total) / safeThreshold);
  const remainderDeg = total - (direction === "cw" ? steps : -steps) * safeThreshold;

  let command: string;
  let hudLabel: string;

  if (mode === "scrub") {
    command = direction === "cw" ? "FASTFORWARD" : "REWIND";
    const sec = steps * 10;
    hudLabel = direction === "cw" ? `+${sec}s` : `−${sec}s`;
  } else if (mode === "volume") {
    command = direction === "cw" ? "VOLUMEUP" : "VOLUMEDOWN";
    hudLabel = direction === "cw" ? `Vol +${steps}` : `Vol −${steps}`;
  } else {
    command = direction === "cw" ? "DOWN" : "UP";
    hudLabel = direction === "cw" ? "Scroll ↓" : "Scroll ↑";
  }

  return {
    steps,
    direction,
    remainderDeg,
    command,
    hudLabel,
  };
}

export function computeScrollWheelRidgeOffset(
  currentOffsetPx: number,
  deltaY: number,
  pitchPx: number = 5
): number {
  const safePitch = Number.isFinite(pitchPx) && pitchPx > 0 ? pitchPx : 5;
  const base = Number.isFinite(currentOffsetPx) ? currentOffsetPx : 0;
  const step = !Number.isFinite(deltaY) || deltaY === 0 ? 0 : deltaY < 0 ? 1.8 : -1.8;
  return (((base + step) % safePitch) + safePitch) % safePitch;
}
