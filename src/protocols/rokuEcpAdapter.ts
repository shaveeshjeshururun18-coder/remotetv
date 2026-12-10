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

    const makeUnsupported = (reason: string, summarySuffix: string): EncodedProtocolFrame => ({
      adapterId: this.id,
      brand: 'roku',
      protocol: this.protocol,
      transport: this.transport,
      method: 'POST',
      endpoint: `http://${target.ip}:${port}/`,
      port,
      body: '',
      summary: `Roku ECP (${target.ip}:${port}) → unsupported (${summarySuffix})`,
      supported: false,
      fallbackNote: reason,
    });

    switch (command.type) {
      case 'volume':
        if (command.op === 'set') {
          return makeUnsupported(
            'Roku ECP does not support setting an absolute volume level; use VolumeUp or VolumeDown steps.',
            'volume:set'
          );
        }
        return makePost(command.op === 'down' ? '/keypress/VolumeDown' : '/keypress/VolumeUp');
      case 'mute':
        return makePost('/keypress/VolumeMute');
      case 'power':
        return makePost(command.state === 'on' || command.state === 'wol' ? '/keypress/PowerOn' : '/keypress/PowerOff');
      case 'channel':
        if (command.op === 'dial') {
          return makeUnsupported(
            'Roku ECP does not provide numeric channel dialing on standard streaming devices; use ChannelUp/ChannelDown or launch a TV channel app.',
            'channel:dial'
          );
        }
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
      case 'open_url':
        return makeUnsupported(
          'Roku OS has no built-in web browser or ECP URL-launch command.',
          'open_url'
        );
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
        if (command.op === 'delete') {
          const count = Math.max(1, Math.min(64, Math.floor(Number(command.count ?? 1))));
          const frames = Array.from({ length: count }, () => makePost('/keypress/Backspace'));
          return {
            ...frames[0],
            frames: count > 1 ? frames : undefined,
            summary: count > 1 ? `POST /keypress/Backspace (x${count})` : frames[0].summary,
          };
        }
        const chars = Array.from(String(command.text || ''));
        if (chars.length === 0) {
          return makeUnsupported('Text input requires at least one character.', 'text:insert:empty');
        }
        const charFrames = chars.map((ch) => makePost(`/keypress/Lit_${encodeURIComponent(ch)}`));
        const first = charFrames[0];
        return {
          ...first,
          frames: charFrames,
          summary:
            charFrames.length === 1
              ? first.summary
              : `POST ${charFrames.length} ECP Lit_ frames (${chars.length} chars) → http://${target.ip}:${port}`,
          supported: true,
        };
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
    if (!frame.supported) {
      return {
        ok: false,
        status: 'unsupported',
        adapterId: this.id,
        brand: 'roku',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: false,
        liveDelivered: false,
        liveError: frame.fallbackNote || 'Unsupported command on Roku ECP.',
      };
    }

    if (!options?.liveLan) {
      return {
        ok: true,
        status: 'encoded',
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
        status: 'failed',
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

    const framesToSend = frame.frames && frame.frames.length > 0 ? frame.frames : [frame];
    const timeoutMs = options.timeoutMs ?? 1200;

    try {
      for (let i = 0; i < framesToSend.length; i++) {
        const step = framesToSend[i];
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const resp = await fetch(step.endpoint, { method: 'POST', signal: ctrl.signal });
          clearTimeout(timer);
          if (!resp.ok) {
            const isForbidden = resp.status === 403;
            return {
              ok: false,
              status: isForbidden ? 'unsupported' : 'failed',
              adapterId: this.id,
              brand: 'roku',
              protocol: this.protocol,
              transport: this.transport,
              summary: frame.summary,
              frame,
              liveAttempted: true,
              liveDelivered: false,
              liveError: isForbidden
                ? 'HTTP 403 Forbidden — enable "Control by mobile apps" in Roku Settings → System → Advanced system settings (Roku OS 14.1+).'
                : `HTTP ${resp.status} at step ${i + 1}/${framesToSend.length}`,
            };
          }
        } finally {
          clearTimeout(timer);
        }
      }
      return {
        ok: true,
        status: 'acknowledged',
        adapterId: this.id,
        brand: 'roku',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: true,
        liveDelivered: true,
      };
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 'timed_out' : 'failed',
        adapterId: this.id,
        brand: 'roku',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: true,
        liveDelivered: false,
        liveError: isTimeout ? `Request timed out after ${timeoutMs}ms` : err instanceof Error ? err.message : 'LAN unreachable',
      };
    }
  }
}
