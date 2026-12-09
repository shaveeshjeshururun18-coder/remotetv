import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  ProtocolSendOptions,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  TvProtocolCredentials,
  clampPort,
  validateLanTargetIp,
} from './types.ts';

// Official Philips JointSPACE v6 key names (/6/input/key)
const PHILIPS_KEY_MAP: Record<string, string> = {
  UP: 'CursorUp',
  DOWN: 'CursorDown',
  LEFT: 'CursorLeft',
  RIGHT: 'CursorRight',
  OK: 'Confirm',
  ENTER: 'Confirm',
  BACK: 'Back',
  HOME: 'Home',
  MENU: 'Options',
  INFO: 'Info',
  EXIT: 'Exit',
  VOLUMEUP: 'VolumeUp',
  VOLUMEDOWN: 'VolumeDown',
  MUTE: 'Mute',
  CHANNELUP: 'ChannelStepUp',
  CHANNELDOWN: 'ChannelStepDown',
  POWER: 'Standby',
  PLAY: 'Play',
  PAUSE: 'Pause',
  PLAY_PAUSE: 'PlayPause',
  STOP: 'Stop',
  REWIND: 'Rewind',
  FAST_FORWARD: 'FastForward',
  INPUT: 'Source',
};

export class PhilipsJointSpaceProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'philips-jointspace-rest';
  public readonly name = 'Philips JointSPACE REST API';
  public readonly protocol = 'JointSPACE HTTP :1925';
  public readonly transport = 'http' as const;
  public readonly defaultPort = 1925;
  public readonly authMode = 'none' as const;
  public readonly supportedBrands = ['philips', 'jointspace'] as const;
  public readonly description = 'Philips Smart TV JointSPACE REST API (:1925) supporting /6/input/key, /6/audio/volume, /6/powerstate, and app launch.';
  public readonly capabilities = {
    power: true,
    volume: true,
    absoluteVolume: true,
    dpad: true,
    textInput: false,
    appLaunch: true,
    youtubeDeepLink: false,
    directPictureControl: false,
    directSoundControl: false,
    mediaPlayback: true,
    urlLaunch: false,
  };

  public supports(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    return clean === 'philips' || clean === 'jointspace';
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    _credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const port = clampPort(target.port, this.defaultPort);
    const makePost = (path: string, body: Record<string, unknown>, label: string): EncodedProtocolFrame => {
      const url = `http://${target.ip}:${port}${path}`;
      return {
        adapterId: this.id,
        brand: 'philips',
        protocol: this.protocol,
        transport: this.transport,
        method: 'POST',
        endpoint: url,
        port,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        summary: `POST ${url} (${label})`,
        supported: true,
      };
    };

    const sendKey = (key: string) => makePost('/6/input/key', { key }, key);

    switch (command.type) {
      case 'volume':
        if (command.op === 'set') {
          const val = Math.max(0, Math.min(60, Math.round(Number(command.value ?? 20) * 0.6)));
          return makePost('/6/audio/volume', { current: val, muted: false }, `volume=${val}`);
        }
        return sendKey(command.op === 'down' ? 'VolumeDown' : 'VolumeUp');

      case 'mute':
        if (typeof command.state === 'boolean') {
          return makePost('/6/audio/volume', { muted: command.state }, `muted=${command.state}`);
        }
        return sendKey('Mute');

      case 'power':
        return makePost(
          '/6/powerstate',
          { powerstate: command.state === 'on' || command.state === 'wol' ? 'On' : 'Standby' },
          command.state === 'on' || command.state === 'wol' ? 'On' : 'Standby'
        );

      case 'channel':
        return sendKey(command.op === 'down' ? 'ChannelStepDown' : 'ChannelStepUp');

      case 'media':
        return sendKey(PHILIPS_KEY_MAP[command.op.toUpperCase()] || 'PlayPause');

      case 'picture':
        return sendKey('PictureStyle');

      case 'sound':
        return sendKey('SoundStyle');

      case 'input':
        return sendKey('Source');

      case 'app':
      case 'youtube': {
        const appName = command.type === 'youtube' ? 'YouTube' : command.appId || 'YouTube';
        return makePost(
          '/6/activities/launch',
          { intent: { action: 'android.intent.action.MAIN', component: { packageName: appName } } },
          `launch=${appName}`
        );
      }

      case 'key': {
        const k = String(command.key || 'OK').toUpperCase();
        if (/^[0-9]$/.test(k)) return sendKey(`Digit${k}`);
        return sendKey(PHILIPS_KEY_MAP[k] || 'Confirm');
      }

      default:
        return sendKey('Confirm');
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
        brand: 'philips',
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
        brand: 'philips',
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
        method: 'POST',
        headers: frame.headers,
        body: typeof frame.body === 'string' ? frame.body : JSON.stringify(frame.body ?? {}),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      return {
        ok: true,
        adapterId: this.id,
        brand: 'philips',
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
        brand: 'philips',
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
