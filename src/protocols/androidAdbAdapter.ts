import net from 'node:net';
import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  ProtocolSendOptions,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  TvProtocolCredentials,
  clampPort,
  sanitizeShellToken,
  sanitizeTvUrl,
  validateLanTargetIp,
} from './types.ts';

// Official Android KeyEvent numeric codes (Android TV, Google TV, Fire TV, Mi TV)
export const ANDROID_KEYEVENTS: Record<string, number> = {
  HOME: 3,
  BACK: 4,
  UP: 19,
  DOWN: 20,
  LEFT: 21,
  RIGHT: 22,
  ENTER: 23,
  OK: 23,
  VOLUMEUP: 24,
  VOLUMEDOWN: 25,
  POWER: 26,
  POWER_OFF: 223,
  POWER_ON: 224,
  MUTE: 164,
  PLAY_PAUSE: 85,
  PLAY: 126,
  PAUSE: 127,
  STOP: 86,
  REWIND: 89,
  FAST_FORWARD: 90,
  CHANNELUP: 166,
  CHANNELDOWN: 167,
  CH_UP: 166,
  CH_DOWN: 167,
  LIST: 172,
  MENU: 82,
  INFO: 165,
  EXIT: 4,
};

const ANDROID_PACKAGE_MAP: Record<string, string> = {
  'youtube.leanback.v4': 'com.google.android.youtube.tv',
  youtube: 'com.google.android.youtube.tv',
  netflix: 'com.netflix.ninja',
  amazon: 'com.amazon.amazonvideo.livingroom',
  'com.startv.hotstar': 'in.startv.hotstar',
  'com.jio.media.ondemand': 'com.jio.media.stb.ondemand',
  'com.sonyliv': 'com.sonyliv',
};

/**
 * Encodes a wire-compliant 24-byte ADB TCP packet (CNXN, OPEN, WRTE, CLSE) per AOSP protocol.txt.
 */
export function encodeAdbPacket(
  command: 'CNXN' | 'OPEN' | 'WRTE' | 'CLSE',
  arg0: number,
  arg1: number,
  data: Buffer | string = ''
): Buffer {
  const payloadBuf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  let checksum = 0;
  for (let i = 0; i < payloadBuf.length; i++) {
    checksum = (checksum + payloadBuf[i]) >>> 0;
  }
  const cmdNum =
    command.charCodeAt(0) |
    (command.charCodeAt(1) << 8) |
    (command.charCodeAt(2) << 16) |
    (command.charCodeAt(3) << 24);
  const magic = (cmdNum ^ 0xffffffff) >>> 0;

  const header = Buffer.alloc(24);
  header.writeUInt32LE(cmdNum >>> 0, 0);
  header.writeUInt32LE(arg0 >>> 0, 4);
  header.writeUInt32LE(arg1 >>> 0, 8);
  header.writeUInt32LE(payloadBuf.length >>> 0, 12);
  header.writeUInt32LE(checksum >>> 0, 16);
  header.writeUInt32LE(magic >>> 0, 20);
  return Buffer.concat([header, payloadBuf]);
}

/**
 * Sends a single ADB shell command over raw TCP (port 5555) with a strict short timeout.
 */
export function sendAdbShellTcp(
  ip: string,
  port: number,
  shellCmd: string,
  timeoutMs = 1500
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        /* noop */
      }
      resolve({ ok, error });
    };

    sock.setTimeout(timeoutMs);
    sock.once('timeout', () => finish(false, `ADB timeout connecting to ${ip}:${port}`));
    sock.once('error', (err) => finish(false, err.message));

    let opened = false;
    sock.on('data', (chunk) => {
      const tag = chunk.subarray(0, 4).toString('ascii');
      if (tag === 'CNXN' && !opened) {
        opened = true;
        sock.write(encodeAdbPacket('OPEN', 1, 0, `shell:${shellCmd}\0`));
        setTimeout(() => finish(true), 120);
      } else if (tag === 'AUTH') {
        finish(false, 'TV requested ADB RSA authorization — accept prompt on TV');
      }
    });

    sock.connect(port, ip, () => {
      sock.write(encodeAdbPacket('CNXN', 0x01000000, 4096, 'host::ssj-click\0'));
    });
  });
}

export function encodeAdbShellCommand(command: TvCommand): string {
  switch (command.type) {
    case 'text':
      if (command.op === 'delete') return 'input keyevent 67';
      return `input text "${sanitizeShellToken(command.text || '').replace(/\s+/g, '%s')}"`;

    case 'youtube':
      if (command.videoId && /^[A-Za-z0-9_-]{11}$/.test(command.videoId)) {
        return `am start -a android.intent.action.VIEW -d "https://www.youtube.com/watch?v=${command.videoId}"`;
      }
      if (command.query) {
        return `am start -a android.intent.action.VIEW -d "https://www.youtube.com/results?search_query=${encodeURIComponent(command.query)}"`;
      }
      return 'monkey -p com.google.android.youtube.tv -c android.intent.category.LEANBACK_LAUNCHER 1';

    case 'open_url': {
      const safeUrl = sanitizeTvUrl(command.url);
      if (safeUrl) {
        return `am start -a android.intent.action.VIEW -d "${sanitizeShellToken(safeUrl)}"`;
      }
      return 'input keyevent 23';
    }

    case 'app': {
      const pkg = (ANDROID_PACKAGE_MAP[command.appId] || command.appId).replace(/[^a-zA-Z0-9._-]/g, '');
      if (command.op === 'close') {
        return `am force-stop ${pkg || 'com.google.android.youtube.tv'}`;
      }
      return `monkey -p ${pkg} 1`;
    }

    case 'picture': {
      if (command.mode) {
        return 'am start -a android.settings.DISPLAY_SETTINGS';
      }
      const rawVal =
        command.settings &&
        (typeof command.settings.backlight === 'number' || typeof command.settings.brightness === 'number')
          ? Number(command.settings.backlight ?? command.settings.brightness)
          : Number(command.value);
      const key = String(command.key || '').toLowerCase();
      if ((key === 'backlight' || key === 'brightness' || command.settings) && Number.isFinite(rawVal)) {
        const clampedPct = Math.max(0, Math.min(100, Math.round(rawVal)));
        const androidLevel = Math.max(10, Math.min(255, Math.round((clampedPct / 100) * 255)));
        return `settings put system screen_brightness ${androidLevel}`;
      }
      return 'am start -a android.settings.DISPLAY_SETTINGS';
    }

    case 'sound':
      return 'am start -a android.settings.SOUND_SETTINGS';

    case 'volume':
      if (command.op === 'down') return `input keyevent ${ANDROID_KEYEVENTS.VOLUMEDOWN}`;
      return `input keyevent ${ANDROID_KEYEVENTS.VOLUMEUP}`;

    case 'mute':
      return `input keyevent ${ANDROID_KEYEVENTS.MUTE}`;

    case 'power':
      if (command.state === 'on' || command.state === 'wol') return `input keyevent ${ANDROID_KEYEVENTS.POWER_ON}`;
      if (command.state === 'off') return `input keyevent ${ANDROID_KEYEVENTS.POWER_OFF}`;
      return `input keyevent ${ANDROID_KEYEVENTS.POWER}`;

    case 'channel':
      if (command.op === 'down') return `input keyevent ${ANDROID_KEYEVENTS.CHANNELDOWN}`;
      return `input keyevent ${ANDROID_KEYEVENTS.CHANNELUP}`;

    case 'media': {
      const code = ANDROID_KEYEVENTS[command.op.toUpperCase()] ?? ANDROID_KEYEVENTS.PLAY_PAUSE;
      return `input keyevent ${code}`;
    }

    case 'input':
      return 'input keyevent 178';

    case 'key': {
      const k = String(command.key || 'OK').toUpperCase();
      if (/^[0-9]$/.test(k)) return `input keyevent ${7 + Number(k)}`;
      return `input keyevent ${ANDROID_KEYEVENTS[k] ?? ANDROID_KEYEVENTS.ENTER}`;
    }

    default:
      return `input keyevent ${ANDROID_KEYEVENTS.ENTER}`;
  }
}

export class AndroidAdbProtocolAdapter implements TvProtocolAdapter {
  public readonly id = 'android-adb-tcp';
  public readonly name = 'Android TV / Fire TV / Mi TV (ADB TCP & Remote v2)';
  public readonly protocol = 'ADB :5555 / Remote v2';
  public readonly transport = 'tcp_adb' as const;
  public readonly defaultPort = 5555;
  public readonly authMode = 'adb_or_pin' as const;
  public readonly supportedBrands = ['androidtv', 'googletv', 'firetv', 'mitv', 'xiaomi', 'shield'] as const;
  public readonly description = 'Standardized ADB TCP (:5555) & Remote v2 (:6467) adapter for Android TV, Google TV, Amazon Fire TV, and Xiaomi Mi TV.';
  public readonly capabilities = {
    power: true,
    volume: true,
    absoluteVolume: false,
    dpad: true,
    textInput: true,
    appLaunch: true,
    youtubeDeepLink: true,
    directPictureControl: true,
    directSoundControl: false,
    mediaPlayback: true,
    urlLaunch: true,
  };

  public supports(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    return (
      clean === 'androidtv' ||
      clean === 'googletv' ||
      clean === 'android' ||
      clean === 'firetv' ||
      clean === 'fire' ||
      clean === 'amazon' ||
      clean === 'mitv' ||
      clean === 'mi' ||
      clean === 'xiaomi' ||
      clean === 'shield'
    );
  }

  public encode(
    command: TvCommand,
    target: TvDeviceTarget,
    credentials?: TvProtocolCredentials,
    brandHint = 'androidtv'
  ): EncodedProtocolFrame {
    const port = clampPort(credentials?.adbPort ?? target.port, this.defaultPort);
    const shellCommand = encodeAdbShellCommand(command);
    const resolvedBrand =
      brandHint === 'firetv' || brandHint === 'mitv' ? brandHint : 'androidtv';
    const protoLabel = resolvedBrand === 'firetv' ? 'ADB :5555' : this.protocol;

    return {
      adapterId: this.id,
      brand: resolvedBrand,
      protocol: protoLabel,
      transport: this.transport,
      endpoint: `adb://${target.ip}:${port}/shell`,
      port,
      shellCommand,
      body: { shell: shellCommand },
      summary: `ADB ${target.ip}:${port} → ${shellCommand}`,
      supported: true,
    };
  }

  public async send(
    command: TvCommand,
    target: TvDeviceTarget,
    options?: ProtocolSendOptions,
    brandHint = 'androidtv'
  ): Promise<ProtocolDispatchResult> {
    const frame = this.encode(command, target, options?.credentials, brandHint);
    if (!options?.liveLan) {
      return {
        ok: true,
        adapterId: this.id,
        brand: frame.brand,
        protocol: frame.protocol,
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
        brand: frame.brand,
        protocol: frame.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: false,
        liveDelivered: false,
        liveError: ipCheck.error,
      };
    }

    const res = await sendAdbShellTcp(target.ip, frame.port, frame.shellCommand || 'input keyevent 23', options.timeoutMs ?? 1200);
    return {
      ok: true,
      adapterId: this.id,
      brand: frame.brand,
      protocol: frame.protocol,
      transport: this.transport,
      summary: frame.summary,
      frame,
      liveAttempted: true,
      liveDelivered: res.ok,
      liveError: res.error,
    };
  }
}
