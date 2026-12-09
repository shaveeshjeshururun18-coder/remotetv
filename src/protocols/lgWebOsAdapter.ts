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

export class LgWebOsProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'lg-webos-ssap';
  public readonly name = 'LG webOS SSAP';
  public readonly protocol = 'SSAP WS :3000';
  public readonly transport = 'ws' as const;
  public readonly defaultPort = 3000;
  public readonly authMode = 'prompt' as const;
  public readonly supportedBrands = ['lg', 'webos'] as const;
  public readonly description = 'LG Smart TV Second Screen Access Protocol (SSAP) over LAN WebSocket.';
  public readonly capabilities = {
    power: true,
    volume: true,
    absoluteVolume: true,
    dpad: true,
    textInput: true,
    appLaunch: true,
    youtubeDeepLink: true,
    directPictureControl: true,
    directSoundControl: true,
    mediaPlayback: true,
    urlLaunch: true,
  };

  public supports(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    return clean === 'lg' || clean === 'webos';
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    _credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const port = clampPort(target.port, this.defaultPort);
    const makeFrame = (uri: string, body: Record<string, unknown>, summary: string): EncodedProtocolFrame => ({
      adapterId: this.id,
      brand: 'lg',
      protocol: this.protocol,
      transport: this.transport,
      endpoint: uri,
      port,
      body: { type: 'request', uri, payload: body },
      summary,
      supported: true,
    });

    switch (command.type) {
      case 'volume':
        if (command.op === 'up') {
          return makeFrame('ssap://audio/volumeUp', {}, 'SSAP ssap://audio/volumeUp');
        }
        if (command.op === 'down') {
          return makeFrame('ssap://audio/volumeDown', {}, 'SSAP ssap://audio/volumeDown');
        }
        return makeFrame(
          'ssap://audio/setVolume',
          { volume: Math.max(0, Math.min(100, Math.round(Number(command.value ?? 20)))) },
          `SSAP ssap://audio/setVolume (${command.value ?? 20})`
        );

      case 'mute':
        return makeFrame(
          'ssap://audio/setMute',
          { mute: command.state === 'toggle' ? true : Boolean(command.state ?? true) },
          `SSAP ssap://audio/setMute (${String(command.state ?? 'toggle')})`
        );

      case 'power':
        if (command.state === 'on' || command.state === 'wol') {
          return makeFrame('wol://magic-packet', { mac: target.mac || '' }, `LG WoL Magic Packet → ${target.ip}`);
        }
        return makeFrame('ssap://system/turnOff', {}, 'SSAP ssap://system/turnOff');

      case 'channel':
        if (command.op === 'up') return makeFrame('ssap://tv/channelUp', {}, 'SSAP ssap://tv/channelUp');
        if (command.op === 'down') return makeFrame('ssap://tv/channelDown', {}, 'SSAP ssap://tv/channelDown');
        return makeFrame(
          'ssap://tv/openChannel',
          { channelNumber: String(command.number ?? '') },
          `SSAP ssap://tv/openChannel (${command.number ?? ''})`
        );

      case 'media': {
        const uriMap: Record<typeof command.op, string> = {
          play: 'ssap://media.controls/play',
          pause: 'ssap://media.controls/pause',
          play_pause: 'ssap://media.controls/play',
          stop: 'ssap://media.controls/stop',
          rewind: 'ssap://media.controls/rewind',
          fast_forward: 'ssap://media.controls/fastForward',
        };
        const uri = uriMap[command.op];
        return makeFrame(uri, {}, `SSAP ${uri}`);
      }

      case 'app':
        if (command.op === 'close') {
          return makeFrame('ssap://system.launcher/close', { id: command.appId }, `SSAP close ${command.appId}`);
        }
        return makeFrame('ssap://system.launcher/launch', { id: command.appId }, `SSAP launch ${command.appId}`);

      case 'youtube': {
        const contentTarget = command.videoId
          ? `v=${command.videoId}`
          : command.query
            ? `https://www.youtube.com/results?search_query=${encodeURIComponent(command.query)}`
            : '';
        return makeFrame(
          'ssap://system.launcher/launch',
          { id: 'youtube.leanback.v4', params: { contentTarget } },
          `SSAP launch youtube.leanback.v4 (${contentTarget || 'home'})`
        );
      }

      case 'input':
        return makeFrame(
          'ssap://tv/switchInput',
          { inputId: command.inputId },
          `SSAP ssap://tv/switchInput (${command.inputId})`
        );

      case 'text':
        if (command.op === 'delete') {
          return makeFrame(
            'ssap://com.webos.service.ime/deleteCharacters',
            { count: command.count ?? 1 },
            `SSAP IME deleteCharacters (${command.count ?? 1})`
          );
        }
        return makeFrame(
          'ssap://com.webos.service.ime/insertText',
          { text: command.text ?? '', replace: 0 },
          `SSAP IME insertText`
        );

      case 'open_url': {
        const safeUrl = sanitizeTvUrl(command.url) || '';
        return makeFrame(
          'ssap://system.launcher/open',
          { target: safeUrl },
          `SSAP ssap://system.launcher/open (${safeUrl || 'invalid'})`
        );
      }

      case 'picture':
        if (command.mode) {
          return makeFrame(
            'ssap://settings/setSystemSettings',
            { category: 'picture', settings: { pictureMode: command.mode } },
            `SSAP ssap://settings/setSystemSettings (pictureMode=${command.mode})`
          );
        }
        return makeFrame(
          'ssap://settings/setSystemSettings',
          {
            category: 'picture',
            settings: command.settings || { [String(command.key || 'backlight')]: Number(command.value ?? 80) },
          },
          'SSAP ssap://settings/setSystemSettings (picture calibration)'
        );

      case 'sound':
        if (command.output) {
          return makeFrame(
            'ssap://audio/changeSoundOutput',
            { output: command.output },
            `SSAP ssap://audio/changeSoundOutput (${command.output})`
          );
        }
        return makeFrame(
          'ssap://settings/setSystemSettings',
          { category: 'sound', settings: { soundMode: command.mode || 'cinema' } },
          `SSAP ssap://settings/setSystemSettings (soundMode=${command.mode || 'cinema'})`
        );

      case 'screen': {
        const uri = command.state === 'off' ? 'ssap://com.webos.service.tvpower/power/turnOffScreen' : 'ssap://com.webos.service.tvpower/power/turnOnScreen';
        return makeFrame(uri, { standbyMode: 'active' }, `SSAP ${uri}`);
      }

      case 'toast':
        return makeFrame(
          'ssap://system.notifications/createToast',
          { message: command.text },
          'SSAP ssap://system.notifications/createToast'
        );

      case 'key': {
        const btn = command.key === 'OK' ? 'ENTER' : command.key;
        return makeFrame(
          'ssap://com.webos.service.networkinput/button',
          { type: 'button', name: btn },
          `SSAP WS :${port} → ${btn}`
        );
      }

      default:
        return makeFrame(
          'ssap://com.webos.service.networkinput/button',
          { action: command.type === 'raw' ? command.action : command.type },
          `${this.protocol} → ${command.type === 'raw' ? command.action : command.type}`
        );
    }
  }

  public async send(
    command: TvCommand,
    target: TvDeviceTarget,
    options?: ProtocolSendOptions
  ): Promise<ProtocolDispatchResult> {
    const frame = this.encode(command, target, options?.credentials);
    return {
      ok: true,
      adapterId: this.id,
      brand: 'lg',
      protocol: this.protocol,
      transport: this.transport,
      summary: frame.summary,
      frame,
      liveAttempted: false,
      liveDelivered: false,
    };
  }
}
