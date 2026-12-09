export interface MobileOrientationSample {
  alpha?: number | null;
  beta?: number | null;
  gamma?: number | null;
  screenAngle?: number | null;
  fallbackAngle?: number;
}

export function normalizeAngle(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  const from = normalizeAngle(fromDeg);
  const to = normalizeAngle(toDeg);
  return ((to - from + 540) % 360) - 180;
}

/**
 * Computes the Red Calibration Ball's target ring angle (0=Top, 90=Right, 180=Bottom, 270=Left)
 * from W3C DeviceOrientationEvent Euler angles (alpha, beta, gamma) and screen orientation angle.
 *
 * - When the phone is held upright or tilted in hand, tracks the real-world vertical axis
 *   around the full 360° ring smoothly with zero gimbal-lock jumps.
 * - When the phone is laid nearly flat on a surface, smoothly blends to compass yaw (alpha)
 *   so rotating the phone flat still rotates the red ball around the ring.
 * - When orientation sensors are unavailable (null), falls back to screenAngle.
 */
export function computeMobileCalibrationAngle(sample: MobileOrientationSample): number {
  const screenAngle = Number.isFinite(sample.screenAngle as number)
    ? normalizeAngle(sample.screenAngle as number)
    : 0;
  const fallback = Number.isFinite(sample.fallbackAngle as number)
    ? normalizeAngle(sample.fallbackAngle as number)
    : 0;

  const hasBeta = typeof sample.beta === "number" && Number.isFinite(sample.beta);
  const hasGamma = typeof sample.gamma === "number" && Number.isFinite(sample.gamma);
  const hasAlpha = typeof sample.alpha === "number" && Number.isFinite(sample.alpha);

  if (!hasBeta && !hasGamma && !hasAlpha) {
    return screenAngle !== 0 ? screenAngle : fallback;
  }

  const betaRad = ((hasBeta ? (sample.beta as number) : 0) * Math.PI) / 180;
  const gammaRad = ((hasGamma ? (sample.gamma as number) : 0) * Math.PI) / 180;
  const screenRad = (screenAngle * Math.PI) / 180;

  // World UP [0, 0, 1] projected into device screen coordinates (X right, Y up)
  const ux = -Math.cos(betaRad) * Math.sin(gammaRad);
  const uy = Math.sin(betaRad);

  // Rotate vector into active screen viewport coordinates
  const cosS = Math.cos(screenRad);
  const sinS = Math.sin(screenRad);
  const sx = ux * cosS - uy * sinS;
  const sy = ux * sinS + uy * cosS;

  const inPlaneMag = Math.hypot(sx, sy);

  // Compass ring angle when phone is rotated flat on a table
  const compassAngle = hasAlpha ? normalizeAngle((sample.alpha as number) - screenAngle) : fallback;

  // Below ~8 deg tilt from flat, rely on compass yaw (alpha)
  if (inPlaneMag < 0.14) {
    return hasAlpha ? compassAngle : fallback;
  }

  const tiltAngle = normalizeAngle((Math.atan2(sx, sy) * 180) / Math.PI);

  // Smoothly blend between compass yaw and tilt angle in the 8°..20° transition band
  if (inPlaneMag < 0.34 && hasAlpha) {
    const t = (inPlaneMag - 0.14) / 0.2;
    const delta = shortestAngleDelta(compassAngle, tiltAngle);
    return normalizeAngle(compassAngle + delta * t);
  }

  return tiltAngle;
}
