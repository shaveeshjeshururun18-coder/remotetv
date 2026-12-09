import { TvCommand, validateLanTargetIp } from './protocols/types.ts';

export type WidgetAction = 'power' | 'mute' | 'vol_down' | 'vol_up';

export const ANDROID_WIDGET_INTENT_ACTIONS = {
  power: 'com.example.lgtvremote.widget.ACTION_POWER',
  mute: 'com.example.lgtvremote.widget.ACTION_MUTE',
  vol_down: 'com.example.lgtvremote.widget.ACTION_VOL_DOWN',
  vol_up: 'com.example.lgtvremote.widget.ACTION_VOL_UP',
} as const;

const INTENT_TO_ACTION: Record<string, WidgetAction> = {
  [ANDROID_WIDGET_INTENT_ACTIONS.power]: 'power',
  [ANDROID_WIDGET_INTENT_ACTIONS.mute]: 'mute',
  [ANDROID_WIDGET_INTENT_ACTIONS.vol_down]: 'vol_down',
  [ANDROID_WIDGET_INTENT_ACTIONS.vol_up]: 'vol_up',
};

export interface AndroidWidgetState {
  tvName: string;
  brand: string;
  tvIp: string;
  volume: number;
  muted: boolean;
  powerOn: boolean;
  lastStatus: string;
  updatedAt: number;
}

export interface WidgetActionTransition {
  nextState: AndroidWidgetState;
  command: TvCommand;
  label: string;
}

export function clampWidgetVolume(value: number): number {
  if (!Number.isFinite(value)) return 20;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function createDefaultWidgetState(
  overrides: Partial<AndroidWidgetState> = {}
): AndroidWidgetState {
  return {
    tvName: overrides.tvName?.trim() || 'Living Room TV',
    brand: overrides.brand?.trim() || 'LG webOS',
    tvIp: overrides.tvIp?.trim() || '192.168.1.50',
    volume: clampWidgetVolume(overrides.volume ?? 20),
    muted: Boolean(overrides.muted ?? false),
    powerOn: overrides.powerOn !== undefined ? Boolean(overrides.powerOn) : true,
    lastStatus: overrides.lastStatus?.trim() || 'Ready',
    updatedAt: overrides.updatedAt ?? Date.now(),
  };
}

/**
 * Strict allowlist matching TvWidgetDispatcher.ALLOWED_ACTIONS on Android.
 * Rejects any unexpected or forged broadcast intent action strings.
 */
export function isAllowedWidgetIntentAction(intentAction: string): boolean {
  return Object.prototype.hasOwnProperty.call(INTENT_TO_ACTION, String(intentAction || ''));
}

export function intentActionToWidgetAction(intentAction: string): WidgetAction | null {
  const key = String(intentAction || '');
  return isAllowedWidgetIntentAction(key) ? INTENT_TO_ACTION[key] : null;
}

/**
 * Translates a Home Screen widget tap into a standardized manufacturer-agnostic TvCommand
 * that routes identically through LG webOS and every brand adapter in TvProtocolRegistry.
 */
export function mapWidgetActionToTvCommand(
  action: WidgetAction,
  state: Pick<AndroidWidgetState, 'powerOn' | 'muted'>
): TvCommand {
  switch (action) {
    case 'power':
      return { type: 'power', state: state.powerOn ? 'off' : 'on' };
    case 'mute':
      return { type: 'mute', state: !state.muted };
    case 'vol_down':
      return { type: 'volume', op: 'down' };
    case 'vol_up':
      return { type: 'volume', op: 'up' };
  }
}

/**
 * Pure state reducer for Android Home Screen widget button taps.
 * Keeps volume clamped to 0..100, unmutes automatically when raising volume,
 * and returns the exact standardized TvCommand + user-facing status label.
 */
export function applyWidgetAction(
  state: AndroidWidgetState,
  action: WidgetAction,
  nowMs: number = Date.now()
): WidgetActionTransition {
  const safeVol = clampWidgetVolume(state.volume);
  const command = mapWidgetActionToTvCommand(action, state);

  switch (action) {
    case 'power': {
      const nextPower = !state.powerOn;
      const label = nextPower ? 'Power On' : 'Power Off';
      return {
        command,
        label,
        nextState: {
          ...state,
          volume: safeVol,
          powerOn: nextPower,
          lastStatus: label,
          updatedAt: nowMs,
        },
      };
    }
    case 'mute': {
      const nextMuted = !state.muted;
      const label = nextMuted ? 'Muted' : 'Unmuted';
      return {
        command,
        label,
        nextState: {
          ...state,
          volume: safeVol,
          muted: nextMuted,
          lastStatus: label,
          updatedAt: nowMs,
        },
      };
    }
    case 'vol_down': {
      const nextVol = clampWidgetVolume(safeVol - 1);
      const label = `Vol ${nextVol}%`;
      return {
        command,
        label,
        nextState: {
          ...state,
          volume: nextVol,
          lastStatus: label,
          updatedAt: nowMs,
        },
      };
    }
    case 'vol_up': {
      const nextVol = clampWidgetVolume(safeVol + 1);
      const label = `Vol ${nextVol}%`;
      return {
        command,
        label,
        nextState: {
          ...state,
          volume: nextVol,
          muted: false,
          lastStatus: label,
          updatedAt: nowMs,
        },
      };
    }
  }
}

export function formatWidgetVolumeLabel(
  state: Pick<AndroidWidgetState, 'volume' | 'muted'>
): string {
  if (state.muted) return 'MUTE';
  return `${clampWidgetVolume(state.volume)}%`;
}

export function validateWidgetTargetHost(
  ip: string
): { ok: true; ip: string } | { ok: false; error: string } {
  return validateLanTargetIp(ip);
}
