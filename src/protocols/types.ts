import { ActionPayload, PictureSettings, parseYouTubeTarget } from '../tvState.ts';

/**
 * Standardized universal remote key codes shared across all TV manufacturers.
 */
export type StandardKeyCode =
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT'
  | 'OK'
  | 'ENTER'
  | 'BACK'
  | 'HOME'
  | 'MENU'
  | 'INFO'
  | 'EXIT'
  | 'LIST'
  | 'VOLUMEUP'
  | 'VOLUMEDOWN'
  | 'MUTE'
  | 'CHANNELUP'
  | 'CHANNELDOWN'
  | 'POWER'
  | 'PLAY'
  | 'PAUSE'
  | 'PLAY_PAUSE'
  | 'STOP'
  | 'REWIND'
  | 'FAST_FORWARD'
  | 'RED'
  | 'GREEN'
  | 'YELLOW'
  | 'BLUE'
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | (string & {});

/**
 * Standardized manufacturer-agnostic command union.
 * Callers issue these commands without knowing anything about SSAP, Tizen WS,
 * Sony IRCC SOAP, Roku ECP, ADB TCP, VIDAA MQTT, Vizio SmartCast, or Philips JointSPACE.
 */
export type TvCommand =
  | { type: 'key'; key: StandardKeyCode }
  | { type: 'volume'; op: 'up' | 'down' | 'set'; value?: number }
  | { type: 'mute'; state?: boolean | 'toggle' }
  | { type: 'power'; state: 'on' | 'off' | 'toggle' | 'wol' }
  | { type: 'channel'; op: 'up' | 'down' | 'dial'; number?: string | number }
  | { type: 'media'; op: 'play' | 'pause' | 'play_pause' | 'stop' | 'rewind' | 'fast_forward' }
  | { type: 'app'; op: 'launch' | 'close'; appId: string }
  | { type: 'youtube'; query?: string; videoId?: string; url?: string }
  | { type: 'input'; inputId: string }
  | { type: 'text'; op: 'insert' | 'delete'; text?: string; count?: number }
  | { type: 'open_url'; url: string }
  | { type: 'picture'; mode?: string; key?: keyof PictureSettings | string; value?: number; settings?: Partial<PictureSettings> }
  | { type: 'sound'; mode?: string; output?: string }
  | { type: 'screen'; state: 'on' | 'off' }
  | { type: 'toast'; text: string }
  | { type: 'pair_pin'; pin: string }
  | { type: 'raw'; action: string; payload?: ActionPayload };

export type ProtocolTransport = 'ws' | 'wss' | 'http' | 'https' | 'tcp_adb' | 'mqtt';

export type ProtocolAuthMode = 'prompt' | 'psk' | 'adb_or_pin' | 'pin' | 'token' | 'none';

export interface TvProtocolCapabilities {
  power: boolean;
  volume: boolean;
  absoluteVolume: boolean;
  dpad: boolean;
  textInput: boolean;
  appLaunch: boolean;
  youtubeDeepLink: boolean;
  directPictureControl: boolean;
  directSoundControl: boolean;
  mediaPlayback: boolean;
  urlLaunch: boolean;
}

export type CommandExecutionStatus =
  | 'requested'
  | 'encoded'
  | 'sent'
  | 'acknowledged'
  | 'executed'
  | 'unsupported'
  | 'timed_out'
  | 'failed';

export interface TvCurrentStateHint {
  muted?: boolean;
  playing?: boolean;
  volume?: number;
}

export interface TvDeviceTarget {
  ip: string;
  port?: number;
  mac?: string;
  clientId?: string;
  currentState?: TvCurrentStateHint;
}

export interface TvProtocolCredentials {
  psk?: string;
  pin?: string;
  token?: string;
  adbPort?: number;
}

export interface EncodedProtocolFrame {
  adapterId: string;
  brand: string;
  protocol: string;
  transport: ProtocolTransport;
  method?: string;
  endpoint: string;
  port: number;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  topic?: string;
  shellCommand?: string;
  summary: string;
  supported: boolean;
  fallbackNote?: string;
  /** Ordered sequence of frames for multi-step commands (e.g. multi-digit channels or multi-char Roku text). */
  frames?: EncodedProtocolFrame[];
}

export interface ProtocolSendOptions {
  liveLan?: boolean;
  timeoutMs?: number;
  credentials?: TvProtocolCredentials;
  currentState?: TvCurrentStateHint;
}

export interface ProtocolDispatchResult {
  ok: boolean;
  status?: CommandExecutionStatus;
  adapterId: string;
  brand: string;
  protocol: string;
  transport: ProtocolTransport;
  summary: string;
  frame: EncodedProtocolFrame;
  liveAttempted: boolean;
  liveDelivered: boolean;
  liveError?: string;
}

export interface TvProtocolDescriptor {
  id: string;
  name: string;
  protocol: string;
  transport: ProtocolTransport;
  defaultPort: number;
  authMode: ProtocolAuthMode;
  supportedBrands: readonly string[];
  capabilities: TvProtocolCapabilities;
  description: string;
}

/**
 * Modular TV Communication Protocol Adapter interface.
 * Implement this interface and register it in TvProtocolRegistry to support
 * any Smart TV manufacturer with zero changes to core dispatch logic.
 */
export interface TvProtocolAdapter {
  readonly id: string;
  readonly name: string;
  readonly protocol: string;
  readonly transport: ProtocolTransport;
  readonly defaultPort: number;
  readonly authMode: ProtocolAuthMode;
  readonly supportedBrands: readonly string[];
  readonly capabilities: TvProtocolCapabilities;
  readonly description: string;

  supports(brand: string): boolean;
  encode(
    command: TvCommand,
    target: TvDeviceTarget,
    credentials?: TvProtocolCredentials,
    brandHint?: string
  ): EncodedProtocolFrame;
  send(
    command: TvCommand,
    target: TvDeviceTarget,
    options?: ProtocolSendOptions,
    brandHint?: string
  ): Promise<ProtocolDispatchResult>;
}

/**
 * Validates that an IP target is a clean, private RFC 1918 LAN IPv4 address
 * before performing live outbound network I/O (blocks loopback, metadata, and public SSRF targets).
 */
export function validateLanTargetIp(ip: string): { ok: true; ip: string } | { ok: false; error: string } {
  const clean = String(ip || '').trim();
  const match = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) {
    return { ok: false, error: 'Target must be a valid IPv4 address.' };
  }
  const octets = match.slice(1).map((n) => Number(n));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return { ok: false, error: 'IPv4 octet out of range (0–255).' };
  }
  const [a, b] = octets;
  const isPrivateLan =
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);

  if (!isPrivateLan) {
    return {
      ok: false,
      error: 'Live TV commands are restricted to private LAN IPv4 addresses (10.x, 172.16–31.x, 192.168.x).',
    };
  }
  return { ok: true, ip: clean };
}

export function sanitizeHeaderValue(value: string, fallback = ''): string {
  const clean = String(value || '').replace(/[\r\n\0]/g, '').trim();
  return clean || fallback;
}

export function escapeXmlText(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeShellToken(value: string): string {
  return String(value || '').replace(/["'`$\\;&|<>\r\n\0]/g, '');
}

export function sanitizeTvUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function clampPort(port: number | undefined, fallback: number): number {
  const n = Number(port);
  if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
  return fallback;
}

export function isTvCommand(input: unknown): input is TvCommand {
  return Boolean(
    input &&
      typeof input === 'object' &&
      'type' in input &&
      typeof (input as { type?: unknown }).type === 'string'
  );
}

/**
 * Normalizes either a legacy ActionPayload (e.g., { action: 'vol_up' }) or an already-typed
 * TvCommand into the standardized TvCommand union.
 */
export function normalizeActionToTvCommand(input: TvCommand | ActionPayload): TvCommand {
  if (isTvCommand(input)) return input;

  const payload = input || {};
  const action = String(payload.action || '').trim().toLowerCase();
  const rawKey = String(payload.key || payload.name || '').trim().toUpperCase();

  switch (action) {
    case 'vol_up':
      return { type: 'volume', op: 'up' };
    case 'vol_down':
      return { type: 'volume', op: 'down' };
    case 'vol_set':
      return { type: 'volume', op: 'set', value: Math.max(0, Math.min(100, Math.round(Number(payload.value ?? 20)))) };
    case 'mute':
      return { type: 'mute', state: payload.value === undefined ? true : Boolean(payload.value) };
    case 'mute_toggle':
      return { type: 'mute', state: 'toggle' };
    case 'power_on':
      return { type: 'power', state: 'on' };
    case 'power_off':
      return { type: 'power', state: 'off' };
    case 'power_toggle':
      return { type: 'power', state: 'toggle' };
    case 'wol':
      return { type: 'power', state: 'wol' };
    case 'ch_up':
      return { type: 'channel', op: 'up' };
    case 'ch_down':
      return { type: 'channel', op: 'down' };
    case 'ch_dial':
      return { type: 'channel', op: 'dial', number: payload.number ?? '' };
    case 'play':
    case 'pause':
    case 'play_pause':
    case 'stop':
    case 'rewind':
    case 'fast_forward':
      return { type: 'media', op: action };
    case 'app':
      return { type: 'app', op: 'launch', appId: String(payload.id || '').trim() };
    case 'close_app':
      return { type: 'app', op: 'close', appId: String(payload.id || '').trim() };
    case 'youtube_launch': {
      const raw = String(payload.query || payload.url || payload.text || '').trim();
      const parsed = parseYouTubeTarget(raw);
      return {
        type: 'youtube',
        query: parsed?.query ?? (raw || undefined),
        videoId: parsed?.videoId,
        url: payload.url ? String(payload.url) : undefined,
      };
    }
    case 'input':
      return { type: 'input', inputId: String(payload.id || '').trim() };
    case 'type_text':
      return { type: 'text', op: 'insert', text: String(payload.text ?? '') };
    case 'delete_char':
      return { type: 'text', op: 'delete', count: Math.max(1, Number(payload.count ?? 1)) };
    case 'ime_enter':
      return { type: 'key', key: 'ENTER' };
    case 'open_url':
      return { type: 'open_url', url: String(payload.url || '').trim() };
    case 'picture_mode':
      return { type: 'picture', mode: String(payload.mode || payload.value || 'cinema').trim() };
    case 'picture_setting':
      return {
        type: 'picture',
        key: payload.key ? String(payload.key) : undefined,
        value: payload.value !== undefined ? Number(payload.value) : undefined,
        settings: payload.settings,
      };
    case 'sound_mode':
      return { type: 'sound', mode: String(payload.mode || payload.value || 'cinema').trim() };
    case 'sound_output':
      return { type: 'sound', output: String(payload.output || payload.value || 'tv_speaker').trim() };
    case 'screen_off':
      return { type: 'screen', state: 'off' };
    case 'screen_on':
      return { type: 'screen', state: 'on' };
    case 'message':
      return { type: 'toast', text: String(payload.text || '') };
    case 'pair_pin':
      return { type: 'pair_pin', pin: String(payload.value || payload.text || '') };
    case 'key':
      return { type: 'key', key: (rawKey || 'OK') as StandardKeyCode };
    default:
      if (rawKey) {
        return { type: 'key', key: rawKey as StandardKeyCode };
      }
      return { type: 'raw', action: action || 'cmd', payload };
  }
}

/**
 * Converts a standardized TvCommand back to an ActionPayload so virtual TV state
 * can stay synchronized when callers hit /api/protocols/dispatch directly.
 */
export function tvCommandToActionPayload(command: TvCommand): ActionPayload {
  switch (command.type) {
    case 'key':
      return { action: 'key', key: command.key, name: command.key };
    case 'volume':
      if (command.op === 'up') return { action: 'vol_up' };
      if (command.op === 'down') return { action: 'vol_down' };
      return { action: 'vol_set', value: command.value ?? 20 };
    case 'mute':
      if (command.state === 'toggle' || command.state === undefined) return { action: 'mute_toggle' };
      return { action: 'mute', value: command.state };
    case 'power':
      if (command.state === 'on') return { action: 'power_on' };
      if (command.state === 'off') return { action: 'power_off' };
      if (command.state === 'wol') return { action: 'wol' };
      return { action: 'power_toggle' };
    case 'channel':
      if (command.op === 'up') return { action: 'ch_up' };
      if (command.op === 'down') return { action: 'ch_down' };
      return { action: 'ch_dial', number: command.number ?? '' };
    case 'media':
      return { action: command.op };
    case 'app':
      return { action: command.op === 'close' ? 'close_app' : 'app', id: command.appId };
    case 'youtube':
      return {
        action: 'youtube_launch',
        query: command.videoId ? `https://www.youtube.com/watch?v=${command.videoId}` : command.query || command.url || '',
        url: command.url,
      };
    case 'input':
      return { action: 'input', id: command.inputId };
    case 'text':
      return command.op === 'delete'
        ? { action: 'delete_char', count: command.count ?? 1 }
        : { action: 'type_text', text: command.text ?? '' };
    case 'open_url':
      return { action: 'open_url', url: command.url };
    case 'picture':
      if (command.mode) return { action: 'picture_mode', mode: command.mode };
      return {
        action: 'picture_setting',
        key: command.key,
        value: command.value,
        settings: command.settings,
      };
    case 'sound':
      if (command.output) return { action: 'sound_output', output: command.output };
      return { action: 'sound_mode', mode: command.mode || 'cinema' };
    case 'screen':
      return { action: command.state === 'off' ? 'screen_off' : 'screen_on' };
    case 'toast':
      return { action: 'message', text: command.text };
    case 'pair_pin':
      return { action: 'pair_pin', value: command.pin };
    case 'raw':
      return command.payload || { action: command.action };
  }
}
