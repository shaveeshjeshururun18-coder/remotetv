import { mapSoundOutputForSony } from '../universalAvControl.ts';
import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  ProtocolSendOptions,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  TvProtocolCredentials,
  clampPort,
  escapeXmlText,
  sanitizeHeaderValue,
  validateLanTargetIp,
} from './types.ts';

export const SONY_IRCC_CODES: Record<string, string> = {
  POWER: 'AAAAAQAAAAEAAAAVAw==',
  POWER_OFF: 'AAAAAQAAAAEAAAAvAw==',
  UP: 'AAAAAQAAAAEAAAB0Aw==',
  DOWN: 'AAAAAQAAAAEAAAB1Aw==',
  LEFT: 'AAAAAQAAAAEAAAA0Aw==',
  RIGHT: 'AAAAAQAAAAEAAAAzAw==',
  ENTER: 'AAAAAQAAAAEAAABlAw==',
  OK: 'AAAAAQAAAAEAAABlAw==',
  BACK: 'AAAAAgAAAJcAAAAjAw==',
  HOME: 'AAAAAQAAAAEAAABgAw==',
  MENU: 'AAAAAgAAAJcAAAA2Aw==',
  INFO: 'AAAAAQAAAAEAAAA6Aw==',
  EXIT: 'AAAAAQAAAAEAAABjAw==',
  VOLUMEUP: 'AAAAAQAAAAEAAAASAw==',
  VOLUMEDOWN: 'AAAAAQAAAAEAAAATAw==',
  MUTE: 'AAAAAQAAAAEAAAAUAw==',
  CHANNELUP: 'AAAAAQAAAAEAAAAQAw==',
  CHANNELDOWN: 'AAAAAQAAAAEAAAARAw==',
  PLAY: 'AAAAAgAAAJcAAAAaAw==',
  PAUSE: 'AAAAAgAAAJcAAAAZAw==',
  PLAY_PAUSE: 'AAAAAgAAAJcAAAAaAw==',
  STOP: 'AAAAAgAAAJcAAAAYAw==',
  REWIND: 'AAAAAgAAAJcAAAAbAw==',
  FAST_FORWARD: 'AAAAAgAAAJcAAAAcAw==',
  NETFLIX: 'AAAAAgAAABoAAAB8Aw==',
  PICTURE_MODE: 'AAAAAQAAAAEAAABkAw==',
  OPTIONS: 'AAAAAgAAAJcAAAA2Aw==',
  INPUT: 'AAAAAQAAAAEAAAAlAw==',
};

export interface SonyHttpRequest {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: string;
}

export function buildSonySoapEnvelope(irccCode: string): string {
  const safeCode = escapeXmlText(irccCode);
  return `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:X_SendIRCC xmlns:u="urn:schemas-sony-com:service:IRCC:1">
      <IRCCCode>${safeCode}</IRCCCode>
    </u:X_SendIRCC>
  </s:Body>
</s:Envelope>`;
}

export class SonyBraviaProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'sony-bravia-ip';
  public readonly name = 'Sony Bravia IP Control (JSON-RPC + IRCC)';
  public readonly protocol = 'Bravia PSK / IRCC';
  public readonly transport = 'http' as const;
  public readonly defaultPort = 80;
  public readonly authMode = 'psk' as const;
  public readonly supportedBrands = ['sony', 'bravia'] as const;
  public readonly description = 'Sony Bravia REST JSON-RPC (/sony/audio, /sony/system, /sony/appControl) + IRCC-IP SOAP with X-Auth-PSK.';
  public readonly capabilities = {
    power: true,
    volume: true,
    absoluteVolume: true,
    dpad: true,
    textInput: false,
    appLaunch: true,
    youtubeDeepLink: true,
    directPictureControl: false,
    directSoundControl: true,
    mediaPlayback: true,
    urlLaunch: false,
  };

  public supports(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    return clean === 'sony' || clean === 'bravia';
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const port = clampPort(target.port, this.defaultPort);
    const hostPort = port === 80 ? target.ip : `${target.ip}:${port}`;
    const cleanPsk = sanitizeHeaderValue(credentials?.psk || '', '0000');

    const jsonRpc = (path: string, bodyObj: Record<string, unknown>): EncodedProtocolFrame => {
      const url = `http://${hostPort}${path}`;
      return {
        adapterId: this.id,
        brand: 'sony',
        protocol: this.protocol,
        transport: this.transport,
        method: 'POST',
        endpoint: url,
        port,
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-PSK': cleanPsk,
        },
        body: JSON.stringify(bodyObj),
        summary: `POST ${url}`,
        supported: true,
      };
    };

    const ircc = (code: string): EncodedProtocolFrame => {
      const url = `http://${hostPort}/sony/IRCC`;
      return {
        adapterId: this.id,
        brand: 'sony',
        protocol: this.protocol,
        transport: this.transport,
        method: 'POST',
        endpoint: url,
        port,
        headers: {
          'Content-Type': 'text/xml; charset=UTF-8',
          SOAPACTION: '"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC"',
          'X-Auth-PSK': cleanPsk,
        },
        body: buildSonySoapEnvelope(code),
        summary: `POST ${url}`,
        supported: true,
      };
    };

    switch (command.type) {
      case 'volume': {
        const volArg =
          command.op === 'up'
            ? '+1'
            : command.op === 'down'
              ? '-1'
              : String(Math.max(0, Math.min(100, Math.round(Number(command.value ?? 20)))));
        return jsonRpc('/sony/audio', {
          method: 'setAudioVolume',
          params: [{ target: 'speaker', volume: volArg }],
          id: 1,
          version: '1.0',
        });
      }

      case 'mute':
        return jsonRpc('/sony/audio', {
          method: 'setAudioMute',
          params: [{ status: command.state === 'toggle' ? true : Boolean(command.state ?? true) }],
          id: 1,
          version: '1.0',
        });

      case 'power':
        return jsonRpc('/sony/system', {
          method: 'setPowerStatus',
          params: [{ status: command.state === 'on' || command.state === 'wol' }],
          id: 1,
          version: '1.0',
        });

      case 'sound':
        if (command.output) {
          return jsonRpc('/sony/audio', {
            method: 'setSoundSettings',
            params: [{ settings: [{ target: 'outputTerminal', value: mapSoundOutputForSony(command.output) }] }],
            id: 1,
            version: '1.1',
          });
        }
        return jsonRpc('/sony/audio', {
          method: 'setSoundSettings',
          params: [{ settings: [{ target: 'soundMode', value: String(command.mode || 'standard').toLowerCase() }] }],
          id: 1,
          version: '1.1',
        });

      case 'picture':
        return ircc(command.mode ? SONY_IRCC_CODES.PICTURE_MODE : SONY_IRCC_CODES.OPTIONS);

      case 'channel':
        if (command.op === 'up') return ircc(SONY_IRCC_CODES.CHANNELUP);
        if (command.op === 'down') return ircc(SONY_IRCC_CODES.CHANNELDOWN);
        return ircc(SONY_IRCC_CODES.ENTER);

      case 'media':
        return ircc(SONY_IRCC_CODES[command.op.toUpperCase()] || SONY_IRCC_CODES.PLAY);

      case 'input':
        return ircc(SONY_IRCC_CODES.INPUT);

      case 'app':
      case 'youtube': {
        const uri =
          command.type === 'youtube'
            ? 'com.sony.dtv.com.google.android.youtube.tv.com.google.android.apps.youtube.tv.activity.ShellActivity'
            : command.appId;
        return jsonRpc('/sony/appControl', {
          method: 'setActiveApp',
          params: [{ uri }],
          id: 1,
          version: '1.0',
        });
      }

      case 'key': {
        const k = String(command.key || 'ENTER').toUpperCase();
        return ircc(SONY_IRCC_CODES[k] || SONY_IRCC_CODES.ENTER);
      }

      default:
        return ircc(SONY_IRCC_CODES.ENTER);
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
        brand: 'sony',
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
        brand: 'sony',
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
        brand: 'sony',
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
        brand: 'sony',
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
