import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  ProtocolSendOptions,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  TvProtocolCredentials,
  clampPort,
  sanitizeTvUrl,
} from './types.ts';

const SAMSUNG_KEY_MAP: Record<string, string> = {
  UP: 'KEY_UP',
  DOWN: 'KEY_DOWN',
  LEFT: 'KEY_LEFT',
  RIGHT: 'KEY_RIGHT',
  ENTER: 'KEY_ENTER',
  OK: 'KEY_ENTER',
  BACK: 'KEY_RETURN',
  HOME: 'KEY_HOME',
  MENU: 'KEY_MENU',
  INFO: 'KEY_INFO',
  EXIT: 'KEY_EXIT',
  LIST: 'KEY_CH_LIST',
  MUTE: 'KEY_MUTE',
  VOLUMEUP: 'KEY_VOLUP',
  VOLUMEDOWN: 'KEY_VOLDOWN',
  CHANNELUP: 'KEY_CHUP',
  CHANNELDOWN: 'KEY_CHDOWN',
  CH_UP: 'KEY_CHUP',
  CH_DOWN: 'KEY_CHDOWN',
  POWER: 'KEY_POWER',
  PLAY: 'KEY_PLAY',
  PAUSE: 'KEY_PAUSE',
  PLAY_PAUSE: 'KEY_PLAY',
  STOP: 'KEY_STOP',
  REWIND: 'KEY_REWIND',
  FAST_FORWARD: 'KEY_FF',
  RED: 'KEY_RED',
  GREEN: 'KEY_GREEN',
  YELLOW: 'KEY_YELLOW',
  BLUE: 'KEY_BLUE',
};

const SAMSUNG_APP_IDS: Record<string, string> = {
  'youtube.leanback.v4': '111299001912',
  youtube: '111299001912',
  netflix: '3201907018807',
  amazon: '3201910019365',
  'com.startv.hotstar': '3201901017640',
  'com.webos.app.browser': 'org.tizen.browser',
};

export class SamsungTizenProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'samsung-tizen-ws';
  public readonly name = 'Samsung Tizen Remote WS';
  public readonly protocol = 'Tizen WS :8001';
  public readonly transport = 'wss' as const;
  public readonly defaultPort = 8002;
  public readonly authMode = 'prompt' as const;
  public readonly supportedBrands = ['samsung', 'tizen'] as const;
  public readonly description = 'Samsung Smart TV Tizen WebSocket channel (ms.remote.control & ed.apps.launch).';
  public readonly capabilities = {
    power: true,
    volume: true,
    absoluteVolume: false,
    dpad: true,
    textInput: true,
    appLaunch: true,
    youtubeDeepLink: true,
    directPictureControl: false,
    directSoundControl: false,
    mediaPlayback: true,
    urlLaunch: true,
  };

  public supports(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    return clean === 'samsung' || clean === 'tizen';
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const port = clampPort(target.port, this.defaultPort);
    const tokenQs = credentials?.token ? `&token=${encodeURIComponent(credentials.token)}` : '';
    const endpoint = `/api/v2/channels/samsung.remote.control?name=U1NKQ2xpY2s=${tokenQs}`;

    const keyFrame = (dataOfCmd: string): EncodedProtocolFrame => ({
      adapterId: this.id,
      brand: 'samsung',
      protocol: this.protocol,
      transport: this.transport,
      endpoint,
      port,
      body: {
        method: 'ms.remote.control',
        params: {
          Cmd: 'Click',
          DataOfCmd: dataOfCmd,
          Option: 'false',
          TypeOfRemote: 'SendRemoteKey',
        },
      },
      summary: `WSS ${target.ip}:${port} → ${dataOfCmd}`,
      supported: true,
    });

    switch (command.type) {
      case 'volume':
        if (command.op === 'set') {
          return {
            adapterId: this.id,
            brand: 'samsung',
            protocol: this.protocol,
            transport: this.transport,
            endpoint,
            port,
            body: { unsupported: 'volume_set', requestedVolume: command.value ?? null },
            summary: `WSS ${target.ip}:${port} → volume:set unsupported on Tizen remote key channel`,
            supported: false,
            fallbackNote:
              'Samsung Tizen WebSocket remote (ms.remote.control) does not support direct absolute volume set; use volume up/down steps or UPnP/SmartThings.',
          };
        }
        return keyFrame(command.op === 'down' ? 'KEY_VOLDOWN' : 'KEY_VOLUP');
      case 'mute':
        return keyFrame('KEY_MUTE');
      case 'power':
        return keyFrame('KEY_POWER');
      case 'channel': {
        if (command.op === 'down') return keyFrame('KEY_CHDOWN');
        if (command.op === 'up') return keyFrame('KEY_CHUP');
        const digits = String(command.number ?? '').replace(/[^0-9]/g, '');
        if (!digits) {
          return {
            adapterId: this.id,
            brand: 'samsung',
            protocol: this.protocol,
            transport: this.transport,
            endpoint,
            port,
            body: { unsupported: 'channel_dial', reason: 'no_digits' },
            summary: `WSS ${target.ip}:${port} → channel:dial requires at least one digit`,
            supported: false,
            fallbackNote: 'Channel dial requires one or more numeric digits (0–9).',
          };
        }
        const keySeq = [...digits.split('').map((d) => `KEY_${d}`), 'KEY_ENTER'];
        const seqFrames = keySeq.map((k) => keyFrame(k));
        const first = seqFrames[0];
        return {
          ...first,
          body: {
            ...(first.body as Record<string, unknown>),
            sequence: keySeq,
          },
          frames: seqFrames,
          summary: `WSS ${target.ip}:${port} → ${keySeq.join(', ')}`,
          supported: true,
        };
      }
      case 'media': {
        if (command.op === 'play_pause') {
          if (typeof target.currentState?.playing === 'boolean') {
            return keyFrame(target.currentState.playing ? 'KEY_PAUSE' : 'KEY_PLAY');
          }
          return {
            ...keyFrame('KEY_PLAY'),
            fallbackNote:
              'Samsung Tizen separates KEY_PLAY and KEY_PAUSE; provide currentState.playing for deterministic toggle.',
          };
        }
        const map: Record<Exclude<typeof command.op, 'play_pause'>, string> = {
          play: 'KEY_PLAY',
          pause: 'KEY_PAUSE',
          stop: 'KEY_STOP',
          rewind: 'KEY_REWIND',
          fast_forward: 'KEY_FF',
        };
        return keyFrame(map[command.op]);
      }
      case 'picture':
        return keyFrame(command.mode ? 'KEY_PMODE' : 'KEY_TOOLS');
      case 'sound':
        return keyFrame(command.output ? 'KEY_TOOLS' : 'KEY_SMODE');
      case 'input':
        return keyFrame('KEY_SOURCE');
      case 'app':
      case 'youtube': {
        const rawId = command.type === 'youtube' ? 'youtube' : command.appId;
        const appId = SAMSUNG_APP_IDS[rawId] || rawId;
        const metaTag =
          command.type === 'youtube' && command.videoId
            ? `https://www.youtube.com/watch?v=${command.videoId}`
            : undefined;
        return {
          adapterId: this.id,
          brand: 'samsung',
          protocol: this.protocol,
          transport: this.transport,
          endpoint,
          port,
          body: {
            method: 'ms.channel.emit',
            params: {
              event: 'ed.apps.launch',
              to: 'host',
              data: {
                appId,
                action_type: 'DEEP_LINK',
                ...(metaTag ? { metaTag } : {}),
              },
            },
          },
          summary: `WSS ${target.ip}:${port} → ed.apps.launch (${appId})`,
          supported: true,
        };
      }
      case 'open_url': {
        const safeUrl = sanitizeTvUrl(command.url) || '';
        return {
          adapterId: this.id,
          brand: 'samsung',
          protocol: this.protocol,
          transport: this.transport,
          endpoint,
          port,
          body: {
            method: 'ms.channel.emit',
            params: {
              event: 'ed.apps.launch',
              to: 'host',
              data: { appId: 'org.tizen.browser', action_type: 'NATIVE_LAUNCH', metaTag: safeUrl },
            },
          },
          summary: `WSS ${target.ip}:${port} → org.tizen.browser (${safeUrl || 'invalid'})`,
          supported: Boolean(safeUrl),
          fallbackNote: safeUrl ? undefined : 'A valid http:// or https:// URL is required.',
        };
      }
      case 'text':
        if (command.op === 'delete') return keyFrame('KEY_BACK_MHP');
        return {
          adapterId: this.id,
          brand: 'samsung',
          protocol: this.protocol,
          transport: this.transport,
          endpoint,
          port,
          body: {
            method: 'ms.remote.control',
            params: {
              Cmd: Buffer.from(command.text || '', 'utf8').toString('base64'),
              DataOfCmd: 'base64',
              TypeOfRemote: 'SendInputString',
            },
          },
          summary: `WSS ${target.ip}:${port} → SendInputString`,
          supported: true,
        };
      case 'key': {
        const k = String(command.key || 'ENTER').toUpperCase();
        const mapped = /^[0-9]$/.test(k) ? `KEY_${k}` : SAMSUNG_KEY_MAP[k] || `KEY_${k}`;
        return keyFrame(mapped);
      }
      default:
        return keyFrame('KEY_ENTER');
    }
  }

  public async send(
    command: TvCommand,
    target: TvDeviceTarget,
    options?: ProtocolSendOptions
  ): Promise<ProtocolDispatchResult> {
    const mergedTarget: TvDeviceTarget = options?.currentState
      ? { ...target, currentState: { ...target.currentState, ...options.currentState } }
      : target;
    const frame = this.encode(command, mergedTarget, options?.credentials);
    return {
      ok: frame.supported,
      status: frame.supported ? 'encoded' : 'unsupported',
      adapterId: this.id,
      brand: 'samsung',
      protocol: this.protocol,
      transport: this.transport,
      summary: frame.summary,
      frame,
      liveAttempted: false,
      liveDelivered: false,
      liveError: frame.supported ? undefined : frame.fallbackNote || 'Unsupported command on Samsung Tizen.',
    };
  }
}
