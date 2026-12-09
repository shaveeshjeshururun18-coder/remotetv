export type HapticEvent =
  | 'dpad_dir'
  | 'dpad_hold'
  | 'dpad_ok'
  | 'jog_detent'
  | 'vol_step'
  | 'vol_milestone'
  | 'vol_boundary'
  | 'mute_on'
  | 'mute_off';

export type HapticPattern = number | number[];

export interface HapticSpec {
  pattern: number[];
  cooldownMs: number;
  label: string;
}

export const HAPTIC_SPECS: Record<HapticEvent, HapticSpec> = {
  dpad_dir: {
    pattern: [12],
    cooldownMs: 25,
    label: 'D-Pad Direction',
  },
  dpad_hold: {
    pattern: [7],
    cooldownMs: 70,
    label: 'D-Pad Repeat',
  },
  dpad_ok: {
    pattern: [18, 28, 12],
    cooldownMs: 40,
    label: 'OK Confirm',
  },
  jog_detent: {
    pattern: [6],
    cooldownMs: 38,
    label: 'Ring Detent',
  },
  vol_step: {
    pattern: [8],
    cooldownMs: 32,
    label: 'Volume Step',
  },
  vol_milestone: {
    pattern: [14, 24, 14],
    cooldownMs: 60,
    label: 'Volume Milestone',
  },
  vol_boundary: {
    pattern: [22, 30, 22],
    cooldownMs: 140,
    label: 'Volume Limit',
  },
  mute_on: {
    pattern: [20, 32, 10],
    cooldownMs: 60,
    label: 'Audio Muted',
  },
  mute_off: {
    pattern: [10, 22, 18],
    cooldownMs: 60,
    label: 'Audio Unmuted',
  },
};

export const VOLUME_MILESTONES = new Set([25, 50, 75]);

export function classifyVolumeHapticEvent(
  prevVolume: number,
  requestedVolume: number,
  clampedVolume: number
): HapticEvent | null {
  const hitLowerLimit = requestedVolume < 0 && prevVolume === 0 && clampedVolume === 0;
  const hitUpperLimit = requestedVolume > 100 && prevVolume === 100 && clampedVolume === 100;
  if (hitLowerLimit || hitUpperLimit) {
    return 'vol_boundary';
  }
  if (clampedVolume === prevVolume) {
    return null;
  }
  if (clampedVolume === 0 || clampedVolume === 100) {
    return 'vol_boundary';
  }
  if (VOLUME_MILESTONES.has(clampedVolume)) {
    return 'vol_milestone';
  }
  return 'vol_step';
}

export interface HapticTransport {
  androidVibratePattern?: (csv: string) => void;
  androidVibrate?: (ms: number) => void;
  navigatorVibrate?: (pattern: HapticPattern) => boolean | void;
}

export interface HapticDispatchResult {
  fired: boolean;
  event: HapticEvent;
  pattern: number[];
  transport: 'android_waveform' | 'android_oneshot' | 'web_vibrate' | 'visual_only' | 'none';
  reason?: 'disabled' | 'cooldown';
}

export class HapticDispatcher {
  private enabled: boolean;
  private lastFiredAt: Partial<Record<HapticEvent, number>> = {};

  constructor(initialEnabled = true) {
    this.enabled = initialEnabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled);
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  trigger(
    event: HapticEvent,
    transport: HapticTransport,
    nowMs = Date.now()
  ): HapticDispatchResult {
    const spec = HAPTIC_SPECS[event];
    if (!this.enabled) {
      return {
        fired: false,
        event,
        pattern: spec.pattern,
        transport: 'none',
        reason: 'disabled',
      };
    }

    const last = this.lastFiredAt[event];
    if (typeof last === 'number' && nowMs - last < spec.cooldownMs) {
      return {
        fired: false,
        event,
        pattern: spec.pattern,
        transport: 'none',
        reason: 'cooldown',
      };
    }

    this.lastFiredAt[event] = nowMs;

    if (typeof transport.androidVibratePattern === 'function') {
      transport.androidVibratePattern(spec.pattern.join(','));
      return {
        fired: true,
        event,
        pattern: spec.pattern,
        transport: 'android_waveform',
      };
    }

    if (typeof transport.androidVibrate === 'function') {
      const totalPulse = spec.pattern.reduce((sum, v, idx) => (idx % 2 === 0 ? sum + v : sum), 0);
      transport.androidVibrate(Math.max(5, Math.min(80, totalPulse)));
      return {
        fired: true,
        event,
        pattern: spec.pattern,
        transport: 'android_oneshot',
      };
    }

    if (typeof transport.navigatorVibrate === 'function') {
      const arg: HapticPattern = spec.pattern.length === 1 ? spec.pattern[0] : spec.pattern;
      transport.navigatorVibrate(arg);
      return {
        fired: true,
        event,
        pattern: spec.pattern,
        transport: 'web_vibrate',
      };
    }

    return {
      fired: true,
      event,
      pattern: spec.pattern,
      transport: 'visual_only',
    };
  }
}
