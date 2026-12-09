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

const ROKU_KEY_MAP: Record<string, string> = {
  UP: 'Up',
  DOWN: 'Down',
  LEFT: 'Left',
  RIGHT: 'Right',
  ENTER: 'Select',
  OK: 'Select',
  BACK: 'Back',
  HOME: 'Home',
  INFO: 'Info',
  MENU: 'Info',
  VOLUMEUP: 'VolumeUp',
  VOLUMEDOWN: 'VolumeDown',
  MUTE: 'VolumeMute',
  CHANNELUP: 'ChannelUp',
  CHANNELDOWN: 'ChannelDown',
  POWER: 'PowerOff',
  PLAY: 'Play',
  PAUSE: 'Play',
  PLAY_PAUSE: 'Play',
  STOP: 'Back',
  REWIND: 'Rev',
  FAST_FORWARD: 'Fwd',
};

const ROKU_APP_IDS: Record<string, string> = {
  'youtube.leanback.v4': '837',
  youtube: '837',
  netflix: '12',
  amazon: '13',
  'com.startv.hotstar': '291097',
};

export class RokuEcpProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'roku-ecp-http';
  public readonly name = 'Roku External Control Protocol (ECP)';
  public readonly protocol = 'Roku ECP :8060';
  public readonly transport = 'http' as const;
  public readonly defaultPort = 8060;
  public readonly authMode = 'none' as const;
  public readonly supportedBrands = ['roku', 'tcl'] as const;
  public readonly description = 'Roku & TCL Smart TV open LAN External Control Protocol over HTTP POST :8060.';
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
    urlLaunch: false,
  };

  public supports(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    return clean === 'roku' || clean === 'tcl';
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    _credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const port = clampPort(target.port, this.defaultPort);
    const makePost = (path: string): EncodedProtocolFrame => {
      const url = `http://${target.ip}:${port}${path}`;
      return {
        adapterId: this.id,
        brand: 'roku',
        protocol: this.protocol,
        transport: this.transport,
        method: 'POST',
        endpoint: url,
        port,
        body: '',
        summary: `POST ${url}`,
        supported: true,
      };
    };

    switch (command.type) {
      case 'volume':
        return makePost(command.op === 'down' ? '/keypress/VolumeDown' : '/keypress/VolumeUp');
      case 'mute':
        return makePost('/keypress/VolumeMute');
      case 'power':
        return makePost(command.state === 'on' || command.state === 'wol' ? '/keypress/PowerOn' : '/keypress/PowerOff');
      case 'channel':
        return makePost(command.op === 'down' ? '/keypress/ChannelDown' : '/keypress/ChannelUp');
      case 'media': {
        const map: Record<typeof command.op, string> = {
          play: '/keypress/Play',
          pause: '/keypress/Play',
          play_pause: '/keypress/Play',
          stop: '/keypress/Back',
          rewind: '/keypress/Rev',
          fast_forward: '/keypress/Fwd',
        };
        return makePost(map[command.op]);
      }
      case 'picture':
      case 'sound':
        return makePost('/keypress/Info');
      case 'input': {
        const cleanInput = String(command.inputId || 'HDMI_1').toUpperCase();
        const m = cleanInput.match(/HDMI[_-]?([1-4])/);
        return makePost(m ? `/keypress/InputHDMI${m[1]}` : '/keypress/InputTuner');
      }
      case 'youtube': {
        const qs = command.videoId
          ? `?contentId=${encodeURIComponent(command.videoId)}`
          : command.query
            ? `?mediaType=movie&keyword=${encodeURIComponent(command.query)}`
            : '';
        return makePost(`/launch/837${qs}`);
      }
      case 'app': {
        const id = ROKU_APP_IDS[command.appId] || command.appId.replace(/[^a-zA-Z0-9._-]/g, '') || '837';
        return makePost(`/launch/${encodeURIComponent(id)}`);
      }
      case 'text': {
        if (command.op === 'delete') return makePost('/keypress/Backspace');
        const firstChar = String(command.text || '').slice(0, 1);
        return makePost(firstChar ? `/keypress/Lit_${encodeURIComponent(firstChar)}` : '/keypress/Select');
      }
      case 'key': {
        const k = String(command.key || 'OK').toUpperCase();
        return makePost(`/keypress/${ROKU_KEY_MAP[k] || 'Select'}`);
      }
      default:
        return makePost('/keypress/Select');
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
        brand: 'roku',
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
        brand: 'roku',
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
      const resp = await fetch(frame.endpoint, { method: 'POST', signal: ctrl.signal });
      clearTimeout(timer);
      return {
        ok: true,
        adapterId: this.id,
        brand: 'roku',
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
        brand: 'roku',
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
