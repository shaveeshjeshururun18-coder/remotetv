import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  ProtocolSendOptions,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  TvProtocolCredentials,
  clampPort,
  sanitizeHeaderValue,
  validateLanTargetIp,
} from './types.ts';

interface VizioKeyTuple {
  CODESET: number;
  CODE: number;
}

// Official Vizio SmartCast API codeset/code pairs (HTTPS :7345)
const VIZIO_KEY_CODES: Record<string, VizioKeyTuple> = {
  DOWN: { CODESET: 3, CODE: 0 },
  LEFT: { CODESET: 3, CODE: 1 },
  OK: { CODESET: 3, CODE: 2 },
  ENTER: { CODESET: 3, CODE: 2 },
  RIGHT: { CODESET: 3, CODE: 7 },
  UP: { CODESET: 3, CODE: 8 },
  BACK: { CODESET: 4, CODE: 0 },
  HOME: { CODESET: 4, CODE: 3 },
  MENU: { CODESET: 4, CODE: 8 },
  INFO: { CODESET: 4, CODE: 6 },
  EXIT: { CODESET: 9, CODE: 0 },
  VOLUMEDOWN: { CODESET: 5, CODE: 0 },
  VOLUMEUP: { CODESET: 5, CODE: 1 },
  MUTE: { CODESET: 5, CODE: 4 },
  CHANNELDOWN: { CODESET: 8, CODE: 0 },
  CHANNELUP: { CODESET: 8, CODE: 1 },
  POWER_OFF: { CODESET: 11, CODE: 0 },
  POWER_ON: { CODESET: 11, CODE: 1 },
  POWER: { CODESET: 11, CODE: 2 },
  PLAY: { CODESET: 2, CODE: 3 },
  PAUSE: { CODESET: 2, CODE: 2 },
  PLAY_PAUSE: { CODESET: 2, CODE: 3 },
  REWIND: { CODESET: 2, CODE: 1 },
  FAST_FORWARD: { CODESET: 2, CODE: 0 },
  INPUT: { CODESET: 7, CODE: 1 },
  PICTURE_MODE: { CODESET: 6, CODE: 0 },
};

const VIZIO_APP_CONFIGS: Record<string, { APP_ID: string; NAME_SPACE: number }> = {
  'youtube.leanback.v4': { APP_ID: '1', NAME_SPACE: 5 },
  youtube: { APP_ID: '1', NAME_SPACE: 5 },
  netflix: { APP_ID: '3', NAME_SPACE: 3 },
  amazon: { APP_ID: '4', NAME_SPACE: 2 },
};

export class VizioSmartCastProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'vizio-smartcast-rest';
  public readonly name = 'Vizio SmartCast HTTPS REST';
  public readonly protocol = 'SmartCast HTTPS :7345';
  public readonly transport = 'https' as const;
  public readonly defaultPort = 7345;
  public readonly authMode = 'pin' as const;
  public readonly supportedBrands = ['vizio', 'smartcast'] as const;
  public readonly description = 'Vizio SmartCast REST API (:7345) using AUTH header, /key_command/, /app/launch, and dynamic audio settings.';
  public readonly capabilities = {
    power: true,
    volume: true,
    absoluteVolume: true,
    dpad: true,
    textInput: false,
    appLaunch: true,
    youtubeDeepLink: false,
    directPictureControl: true,
    directSoundControl: true,
    mediaPlayback: true,
    urlLaunch: false,
  };

  public supports(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    return clean === 'vizio' || clean === 'smartcast';
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const port = clampPort(target.port, this.defaultPort);
    const authToken = sanitizeHeaderValue(credentials?.token || credentials?.pin || '', '');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(authToken ? { AUTH: authToken } : {}),
    };

    const makeRest = (path: string, body: Record<string, unknown>, label: string): EncodedProtocolFrame => {
      const url = `https://${target.ip}:${port}${path}`;
      return {
        adapterId: this.id,
        brand: 'vizio',
        protocol: this.protocol,
        transport: this.transport,
        method: 'PUT',
        endpoint: url,
        port,
        headers,
        body: JSON.stringify(body),
        summary: `PUT ${url} (${label})`,
        supported: true,
      };
    };

    const keyCmd = (tuple: VizioKeyTuple, label: string) =>
      makeRest('/key_command/', { KEYLIST: [{ CODESET: tuple.CODESET, CODE: tuple.CODE, ACTION: 'KEYPRESS' }] }, label);

    switch (command.type) {
      case 'volume':
        if (command.op === 'set') {
          const val = Math.max(0, Math.min(100, Math.round(Number(command.value ?? 20))));
          return makeRest(
            '/menu_native/dynamic/tv_settings/audio/volume',
            { REQUEST: 'MODIFY', VALUE: val },
            `volume=${val}`
          );
        }
        return keyCmd(
          command.op === 'down' ? VIZIO_KEY_CODES.VOLUMEDOWN : VIZIO_KEY_CODES.VOLUMEUP,
          command.op === 'down' ? 'VOL_DOWN' : 'VOL_UP'
        );

      case 'mute':
        return keyCmd(VIZIO_KEY_CODES.MUTE, 'MUTE');

      case 'power':
        if (command.state === 'on' || command.state === 'wol') return keyCmd(VIZIO_KEY_CODES.POWER_ON, 'POWER_ON');
        if (command.state === 'off') return keyCmd(VIZIO_KEY_CODES.POWER_OFF, 'POWER_OFF');
        return keyCmd(VIZIO_KEY_CODES.POWER, 'POWER_TOGGLE');

      case 'channel':
        return keyCmd(
          command.op === 'down' ? VIZIO_KEY_CODES.CHANNELDOWN : VIZIO_KEY_CODES.CHANNELUP,
          command.op === 'down' ? 'CH_DOWN' : 'CH_UP'
        );

      case 'media': {
        const tuple = VIZIO_KEY_CODES[command.op.toUpperCase()] || VIZIO_KEY_CODES.PLAY;
        return keyCmd(tuple, command.op.toUpperCase());
      }

      case 'app':
      case 'youtube': {
        const rawId = command.type === 'youtube' ? 'youtube' : command.appId;
        const cfg = VIZIO_APP_CONFIGS[rawId] || { APP_ID: rawId || '1', NAME_SPACE: 5 };
        return makeRest(
          '/app/launch',
          { VALUE: { APP_ID: cfg.APP_ID, NAME_SPACE: cfg.NAME_SPACE, MESSAGE: null } },
          `app=${rawId}`
        );
      }

      case 'picture': {
        if (command.mode) {
          const rawMode = String(command.mode).toLowerCase();
          const vizioMode = rawMode.includes('dark') || rawMode.includes('isf')
            ? 'Calibrated Dark'
            : rawMode.includes('cinema') || rawMode.includes('calibrat') || rawMode.includes('movie')
              ? 'Calibrated'
              : rawMode.includes('vivid')
                ? 'Vivid'
                : rawMode.includes('game')
                  ? 'Game'
                  : rawMode.includes('sport') || rawMode.includes('bright')
                    ? 'Bright'
                    : 'Standard';
          return makeRest(
            '/menu_native/dynamic/tv_settings/picture/picture_mode',
            { REQUEST: 'MODIFY', VALUE: vizioMode },
            `picture_mode=${vizioMode}`
          );
        }
        const allowedKeys = ['backlight', 'brightness', 'contrast', 'color', 'sharpness'] as const;
        type VizioSliderKey = (typeof allowedKeys)[number];
        const rawKey = String(command.key || (command.settings ? Object.keys(command.settings)[0] : 'backlight')).toLowerCase();
        const safeKey: VizioSliderKey = (allowedKeys as readonly string[]).includes(rawKey)
          ? (rawKey as VizioSliderKey)
          : 'backlight';
        const fromSettings = command.settings?.[safeKey];
        const rawVal = typeof fromSettings === 'number' ? fromSettings : Number(command.value ?? 50);
        const val = Math.max(0, Math.min(100, Math.round(Number.isFinite(rawVal) ? rawVal : 50)));
        return makeRest(
          `/menu_native/dynamic/tv_settings/picture/${safeKey}`,
          { REQUEST: 'MODIFY', VALUE: val },
          `${safeKey}=${val}`
        );
      }

      case 'sound': {
        if (command.output) {
          const out = String(command.output).toLowerCase();
          const speakersVal = out.includes('arc') || out.includes('optical') || out.includes('bt') || out.includes('soundbar')
            ? 'Off'
            : 'On';
          return makeRest(
            '/menu_native/dynamic/tv_settings/audio/speakers',
            { REQUEST: 'MODIFY', VALUE: speakersVal },
            `speakers=${speakersVal}`
          );
        }
        const rawSnd = String(command.mode || 'auto').toLowerCase();
        const eqMode = rawSnd.includes('cinema') || rawSnd.includes('movie')
          ? 'Movie'
          : rawSnd.includes('music')
            ? 'Music'
            : rawSnd.includes('night')
              ? 'Night'
              : rawSnd.includes('direct') || rawSnd.includes('standard')
                ? 'Direct'
                : 'Auto';
        return makeRest(
          '/menu_native/dynamic/tv_settings/audio/eq',
          { REQUEST: 'MODIFY', VALUE: eqMode },
          `audio_eq=${eqMode}`
        );
      }

      case 'input':
        return keyCmd(VIZIO_KEY_CODES.INPUT, 'INPUT_CYCLE');

      case 'key': {
        const k = String(command.key || 'OK').toUpperCase();
        return keyCmd(VIZIO_KEY_CODES[k] || VIZIO_KEY_CODES.OK, k);
      }

      default:
        return keyCmd(VIZIO_KEY_CODES.OK, 'OK');
    }
  }

  public async send(
    command: TvCommand,
    target: TvDeviceTarget,
    options?: ProtocolSendOptions
  ): Promise<ProtocolDispatchResult> {
    const frame = this.encode(command, target, options?.credentials);
    if (!options?.liveLan) {
      return {
        ok: true,
        adapterId: this.id,
        brand: 'vizio',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: false,
        liveDelivered: false,
      };
    }

    const ipCheck = validateLanTargetIp(target.ip);
    if (!ipCheck.ok) {
      return {
        ok: false,
        adapterId: this.id,
        brand: 'vizio',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: false,
        liveDelivered: false,
        liveError: ipCheck.error,
      };
    }

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), options.timeoutMs ?? 1200);
      const resp = await fetch(frame.endpoint, {
        method: frame.method || 'PUT',
        headers: frame.headers,
        body: typeof frame.body === 'string' ? frame.body : JSON.stringify(frame.body ?? {}),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      return {
        ok: true,
        adapterId: this.id,
        brand: 'vizio',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: true,
        liveDelivered: resp.ok,
        liveError: resp.ok ? undefined : `HTTP ${resp.status}`,
      };
    } catch (err) {
      return {
        ok: true,
        adapterId: this.id,
        brand: 'vizio',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: true,
        liveDelivered: false,
        liveError: err instanceof Error ? err.message : 'LAN unreachable',
      };
    }
  }
}
