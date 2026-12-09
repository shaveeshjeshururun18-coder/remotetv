import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  ProtocolSendOptions,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  TvProtocolCredentials,
  clampPort,
} from './types.ts';

export interface HisenseMqttPayload {
  topic: string;
  payload: string;
  port: number;
}

const VIDAA_KEY_MAP: Record<string, string> = {
  UP: 'KEY_UP',
  DOWN: 'KEY_DOWN',
  LEFT: 'KEY_LEFT',
  RIGHT: 'KEY_RIGHT',
  ENTER: 'KEY_OK',
  OK: 'KEY_OK',
  BACK: 'KEY_RETURNS',
  HOME: 'KEY_HOME',
  MENU: 'KEY_MENU',
  INFO: 'KEY_INFO',
  EXIT: 'KEY_EXIT',
  MUTE: 'KEY_MUTE',
  VOLUMEUP: 'KEY_VOLUMEUP',
  VOLUMEDOWN: 'KEY_VOLUMEDOWN',
  CHANNELUP: 'KEY_CHANNELUP',
  CHANNELDOWN: 'KEY_CHANNELDOWN',
  POWER: 'KEY_POWER',
  PLAY: 'KEY_PLAY',
  PAUSE: 'KEY_PAUSE',
  PLAY_PAUSE: 'KEY_PLAY',
  STOP: 'KEY_STOP',
  REWIND: 'KEY_BACKWARDS',
  FAST_FORWARD: 'KEY_FORWARDS',
};

const VIDAA_APP_MAP: Record<string, string> = {
  'youtube.leanback.v4': 'youtube',
  youtube: 'youtube',
  netflix: 'netflix',
  amazon: 'amazon',
};

export class HisenseVidaaProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'hisense-vidaa-mqtt';
  public readonly name = 'Hisense VIDAA RemoteNow MQTT';
  public readonly protocol = 'VIDAA MQTT :36669';
  public readonly transport = 'mqtt' as const;
  public readonly defaultPort = 36669;
  public readonly authMode = 'pin' as const;
  public readonly supportedBrands = ['hisense', 'vidaa'] as const;
  public readonly description = 'Hisense VIDAA OS encrypted RemoteNow MQTT topics over port 36669 with 4-digit PIN auth.';
  public readonly capabilities = {
    power: true,
    volume: true,
    absoluteVolume: false,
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
    return clean === 'hisense' || clean === 'vidaa';
  }

  public buildMqttPayload(
    clientId: string,
    command: TvCommand,
    pin?: string,
    port = this.defaultPort
  ): HisenseMqttPayload {
    const cleanId = (clientId || 'ssjclick').replace(/[^a-zA-Z0-9_-]/g, '') || 'ssjclick';

    if (command.type === 'pair_pin' && (command.pin || pin)) {
      return {
        port,
        topic: `/remoteapp/tv/ui_service/${cleanId}/actions/authenticationcode`,
        payload: JSON.stringify({ authNum: String(command.pin || pin || '').trim() }),
      };
    }

    if (command.type === 'app' || command.type === 'youtube') {
      const rawId = command.type === 'youtube' ? 'youtube' : command.appId || 'youtube';
      const appName = VIDAA_APP_MAP[rawId] || rawId;
      return {
        port,
        topic: `/remoteapp/tv/ui_service/${cleanId}/actions/launchapp`,
        payload: JSON.stringify({ appId: appName, name: appName, urlType: 37 }),
      };
    }

    let vidaaKey = 'KEY_OK';
    switch (command.type) {
      case 'volume':
        vidaaKey = command.op === 'down' ? 'KEY_VOLUMEDOWN' : 'KEY_VOLUMEUP';
        break;
      case 'mute':
        vidaaKey = 'KEY_MUTE';
        break;
      case 'power':
        vidaaKey = 'KEY_POWER';
        break;
      case 'channel':
        vidaaKey = command.op === 'down' ? 'KEY_CHANNELDOWN' : 'KEY_CHANNELUP';
        break;
      case 'picture':
        vidaaKey = 'KEY_PICTURE';
        break;
      case 'sound':
        vidaaKey = 'KEY_SOUND';
        break;
      case 'media':
        vidaaKey = VIDAA_KEY_MAP[command.op.toUpperCase()] || 'KEY_PLAY';
        break;
      case 'input':
        vidaaKey = 'KEY_SOURCE';
        break;
      case 'key':
        vidaaKey = VIDAA_KEY_MAP[String(command.key || 'OK').toUpperCase()] || 'KEY_OK';
        break;
      default:
        vidaaKey = 'KEY_OK';
        break;
    }

    return {
      port,
      topic: `/remoteapp/tv/remote_service/${cleanId}/actions/sendkey`,
      payload: vidaaKey,
    };
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const port = clampPort(target.port, this.defaultPort);
    const mqtt = this.buildMqttPayload(target.clientId || 'ssjclick', command, credentials?.pin, port);
    return {
      adapterId: this.id,
      brand: 'hisense',
      protocol: this.protocol,
      transport: this.transport,
      endpoint: `mqtt://${target.ip}:${mqtt.port}${mqtt.topic}`,
      port: mqtt.port,
      topic: mqtt.topic,
      body: mqtt.payload,
      summary: `MQTT :${mqtt.port} ${mqtt.topic} (${mqtt.payload})`,
      supported: true,
    };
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
      brand: 'hisense',
      protocol: this.protocol,
      transport: this.transport,
      summary: frame.summary,
      frame,
      liveAttempted: false,
      liveDelivered: false,
    };
  }
}
