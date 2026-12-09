export type CloudRelayMode = 'local' | 'home_bridge' | 'global_remote';

export type CloudTvBrand =
  | 'lg'
  | 'samsung'
  | 'roku'
  | 'sony'
  | 'android'
  | 'firetv'
  | 'mitv'
  | 'hisense';

export type CloudCommandAction =
  | 'power_on'
  | 'power_off'
  | 'power_toggle'
  | 'vol_set'
  | 'vol_up'
  | 'vol_down'
  | 'mute'
  | 'mute_toggle'
  | 'key'
  | 'app'
  | 'input'
  | 'play'
  | 'pause'
  | 'fast_forward'
  | 'rewind'
  | 'message'
  | 'sound_mode'
  | 'picture_mode'
  | 'screen_off'
  | 'screen_on'
  | 'wake';

export const ALLOWED_CLOUD_BRANDS: readonly CloudTvBrand[] = [
  'lg',
  'samsung',
  'roku',
  'sony',
  'android',
  'firetv',
  'mitv',
  'hisense',
] as const;

export const ALLOWED_CLOUD_ACTIONS: readonly CloudCommandAction[] = [
  'power_on',
  'power_off',
  'power_toggle',
  'vol_set',
  'vol_up',
  'vol_down',
  'mute',
  'mute_toggle',
  'key',
  'app',
  'input',
  'play',
  'pause',
  'fast_forward',
  'rewind',
  'message',
  'sound_mode',
  'picture_mode',
  'screen_off',
  'screen_on',
  'wake',
] as const;

// Verbatim limits synced with firebase-blueprint.json and firestore.rules
export const CLOUD_RELAY_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]{1,128}$/,
  idMax: 128,
  nameMax: 60,
  roomMax: 40,
  tvNameMax: 80,
  tvIpMax: 64,
  bridgeHostLabelMax: 80,
  activeAppMax: 80,
  soundModeMax: 40,
  targetValueMax: 160,
  senderLabelMax: 60,
  resultNoteMax: 120,
} as const;

export function sanitizeCloudId(raw: string, fallback = 'bridge_home'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, CLOUD_RELAY_LIMITS.idMax);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function clampText(raw: unknown, maxLen: number, fallback = ''): string {
  const str = String(raw ?? '').trim();
  if (!str) return fallback.slice(0, maxLen);
  return str.slice(0, maxLen);
}

export function normalizeCloudTvBrand(raw: unknown): CloudTvBrand {
  const v = String(raw || 'lg').trim().toLowerCase();
  if (v.includes('samsung') || v.includes('tizen')) return 'samsung';
  if (v.includes('roku')) return 'roku';
  if (v.includes('sony') || v.includes('bravia')) return 'sony';
  if (v.includes('fire')) return 'firetv';
  if (v.includes('mi') || v.includes('xiaomi') || v.includes('patchwall')) return 'mitv';
  if (v.includes('hisense') || v.includes('vidaa')) return 'hisense';
  if (v.includes('android') || v.includes('google')) return 'android';
  return 'lg';
}

export interface NormalizedCloudCommand {
  action: CloudCommandAction;
  targetValue: string;
}

export function mapRemoteActionToCloudCommand(
  payload: Record<string, unknown> | null | undefined,
): NormalizedCloudCommand | null {
  if (!payload || typeof payload !== 'object') return null;
  const rawAction = String(payload.action || '').trim().toLowerCase();

  const aliasMap: Record<string, CloudCommandAction> = {
    power_on: 'power_on',
    power_off: 'power_off',
    power: 'power_toggle',
    power_toggle: 'power_toggle',
    vol_set: 'vol_set',
    volume_set: 'vol_set',
    vol_up: 'vol_up',
    volume_up: 'vol_up',
    vol_down: 'vol_down',
    volume_down: 'vol_down',
    mute: 'mute',
    mute_toggle: 'mute_toggle',
    key: 'key',
    app: 'app',
    input: 'input',
    play: 'play',
    pause: 'pause',
    fast_forward: 'fast_forward',
    rewind: 'rewind',
    message: 'message',
    toast: 'message',
    sound_mode: 'sound_mode',
    picture_mode: 'picture_mode',
    screen_off: 'screen_off',
    screen_on: 'screen_on',
    wake: 'wake',
  };

  const action = aliasMap[rawAction];
  if (!action) return null;

  let target = '';
  if (action === 'vol_set') {
    const n = Math.max(0, Math.min(100, Math.round(Number(payload.value ?? 20))));
    target = String(Number.isFinite(n) ? n : 20);
  } else if (action === 'mute') {
    target = payload.value === false ? 'false' : 'true';
  } else if (action === 'key') {
    target = clampText(payload.name ?? payload.key ?? 'ENTER', CLOUD_RELAY_LIMITS.targetValueMax, 'ENTER');
  } else if (action === 'app' || action === 'input') {
    target = clampText(payload.id ?? payload.value ?? '', CLOUD_RELAY_LIMITS.targetValueMax);
  } else if (action === 'message') {
    target = clampText(payload.text ?? payload.message ?? '', CLOUD_RELAY_LIMITS.targetValueMax);
  } else if (action === 'sound_mode' || action === 'picture_mode') {
    target = clampText(payload.mode ?? payload.value ?? '', CLOUD_RELAY_LIMITS.targetValueMax);
  } else if (payload.value !== undefined) {
    target = clampText(payload.value, CLOUD_RELAY_LIMITS.targetValueMax);
  }

  return { action, targetValue: target };
}

export function mapCloudCommandToLocalAction(
  cmd: { action?: unknown; targetValue?: unknown } | null | undefined,
): Record<string, unknown> | null {
  if (!cmd || typeof cmd !== 'object') return null;
  const action = String(cmd.action || '').trim() as CloudCommandAction;
  if (!ALLOWED_CLOUD_ACTIONS.includes(action)) return null;
  const val = clampText(cmd.targetValue ?? '', CLOUD_RELAY_LIMITS.targetValueMax);

  switch (action) {
    case 'vol_set': {
      const n = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
      return { action: 'vol_set', value: n };
    }
    case 'mute':
      return { action: 'mute', value: val !== 'false' };
    case 'key':
      return { action: 'key', name: val || 'ENTER' };
    case 'app':
      return { action: 'app', id: val };
    case 'input':
      return { action: 'input', id: val };
    case 'message':
      return { action: 'message', text: val };
    case 'sound_mode':
      return { action: 'sound_mode', mode: val || 'standard' };
    case 'picture_mode':
      return { action: 'picture_mode', mode: val || 'standard' };
    default:
      return { action };
  }
}

export function isBridgeConsideredOnline(
  onlineFlag: boolean,
  lastHeartbeatMs: number | null | undefined,
  nowMs = Date.now(),
  staleAfterMs = 90_000,
): boolean {
  if (!onlineFlag) return false;
  if (!Number.isFinite(lastHeartbeatMs) || !lastHeartbeatMs) return true;
  return nowMs - lastHeartbeatMs <= staleAfterMs;
}

export function buildBridgeStatePayload(input: {
  ownerId: string;
  name: string;
  room: string;
  tvName: string;
  tvBrand: string;
  tvIp: string;
  bridgeHostLabel: string;
  online: boolean;
  power: boolean;
  volume: number;
  muted: boolean;
  activeApp: string;
  soundMode: string;
}) {
  return {
    ownerId: sanitizeCloudId(input.ownerId, 'user'),
    name: clampText(input.name, CLOUD_RELAY_LIMITS.nameMax, 'Home TV Bridge'),
    room: clampText(input.room, CLOUD_RELAY_LIMITS.roomMax, 'Living Room'),
    tvName: clampText(input.tvName, CLOUD_RELAY_LIMITS.tvNameMax, 'Smart TV'),
    tvBrand: normalizeCloudTvBrand(input.tvBrand),
    tvIp: clampText(input.tvIp, CLOUD_RELAY_LIMITS.tvIpMax, ''),
    bridgeHostLabel: clampText(input.bridgeHostLabel, CLOUD_RELAY_LIMITS.bridgeHostLabelMax, 'Web Bridge'),
    online: Boolean(input.online),
    power: Boolean(input.power),
    volume: Math.max(0, Math.min(100, Math.round(Number(input.volume) || 0))),
    muted: Boolean(input.muted),
    activeApp: clampText(input.activeApp, CLOUD_RELAY_LIMITS.activeAppMax, 'Live TV'),
    soundMode: clampText(input.soundMode, CLOUD_RELAY_LIMITS.soundModeMax, 'Standard'),
  };
}
