import { ImeContentType, normalizeImeContentType } from './tvKeyboardSync.ts';

export interface TvAppInfo {
  id: string;
  title: string;
  icon_url: string;
  removable: boolean;
  system: boolean;
  accent: string;
  shortLabel: string;
}

export interface TvSourceInfo {
  id: string;
  label: string;
  appId: string;
}

export interface SoundOutputInfo {
  id: string;
  label: string;
}

export type TvBrand =
  | 'lg'
  | 'samsung'
  | 'roku'
  | 'sony'
  | 'androidtv'
  | 'firetv'
  | 'mitv'
  | 'hisense'
  | 'vizio'
  | 'philips';

export interface DiscoveredTv {
  ip: string;
  paired: boolean;
  active: boolean;
  name: string;
  mac: string;
  brand: TvBrand;
  brand_label: string;
  protocol: string;
  model: string;
  webos: string;
  discovery_protocol?: 'SSDP' | 'mDNS' | 'SSDP + mDNS';
  service_type?: string;
  hostname?: string;
  port?: number;
  rtt_ms?: number;
}

export interface PictureSettings {
  backlight: number;
  contrast: number;
  brightness: number;
  color: number;
  sharpness: number;
}

export interface YouTubeTarget {
  mode: 'video' | 'search';
  videoId?: string;
  query?: string;
  contentTarget: string;
  label: string;
}

export interface TvSnapshot {
  connected: boolean;
  power: 'on' | 'off';
  screen: 'on' | 'off';
  volume: number;
  muted: boolean;
  app_id: string;
  app: string;
  ch_num: string;
  ch_name: string;
  channel: string;
  sound: string;
  brand: TvBrand;
  brand_label: string;
  protocol: string;
  model: string;
  webos: string;
  notify_enabled: boolean;
  host: string;
  mac: string;
  detecting: boolean;
  last_error: string;
  last_seen: number;
  lan_url: string;
  has_apk: boolean;
  last_key: string;
  last_toast: string;
  picture_mode: string;
  sound_mode: string;
  picture_settings: PictureSettings;
  sleep_timer_end: number | null;
  ime_active: boolean;
  ime_session_id: number;
  ime_content_type: ImeContentType;
  ime_app_title: string;
  ime_source: 'tv_auto' | 'manual' | 'app_search';
}

export interface ActionPayload {
  action?: string;
  value?: number | boolean | string;
  name?: string;
  key?: string;
  mode?: string;
  id?: string;
  title?: string;
  output?: string;
  number?: string | number;
  text?: string;
  count?: number;
  url?: string;
  query?: string;
  minutes?: number;
  settings?: Partial<PictureSettings>;
  active?: boolean;
  focused?: boolean;
  contentType?: string;
  source?: string;
  app?: string;
}

export interface ActionResult {
  ok: boolean;
  status?: number;
  error?: string;
  volume?: number;
  wol_sent?: boolean;
  method?: 'direct' | 'guided';
  message?: string;
  target?: YouTubeTarget;
  state?: TvSnapshot;
}

export interface MousePayload {
  op?: string;
  dx?: number;
  dy?: number;
  down?: number;
  mode?: 'auto' | 'cursor' | 'swipe';
  direction?: string;
}

export const DEFAULT_SOUND_OUTPUTS: SoundOutputInfo[] = [
  { id: 'tv_speaker', label: 'Internal TV Speaker (20W)' },
  { id: 'tv_speaker_headphone', label: 'TV Speaker + Headphone' },
  { id: 'external_arc', label: 'HDMI 2 (ARC)' },
  { id: 'external_optical', label: 'Optical Out' },
  { id: 'bt_soundbar', label: 'Bluetooth Audio / Soundbar' },
  { id: 'tv_external_speaker', label: 'TV Speaker + Optical' },
  { id: 'headphone', label: 'Wired Headphones' },
  { id: 'lineout', label: 'Audio Line Out' },
];

export const DEFAULT_SOURCES: TvSourceInfo[] = [
  { id: 'HDMI_1', label: 'HDMI 1 (Set-Top Box)', appId: 'com.webos.app.hdmi1' },
  { id: 'HDMI_2', label: 'HDMI 2 (ARC Soundbar)', appId: 'com.webos.app.hdmi2' },
  { id: 'HDMI_3', label: 'HDMI 3 (Console / PC)', appId: 'com.webos.app.hdmi3' },
  { id: 'AV_1', label: 'AV Component', appId: 'com.webos.app.externalinput.av1' },
];

export const DEFAULT_APPS: TvAppInfo[] = [
  {
    id: 'com.webos.app.livetv',
    title: 'Live TV',
    icon_url: '/api/icon/com.webos.app.livetv',
    removable: false,
    system: true,
    accent: '#00E5FF',
    shortLabel: 'TV',
  },
  {
    id: 'netflix',
    title: 'Netflix',
    icon_url: '/api/icon/netflix',
    removable: true,
    system: false,
    accent: '#E50914',
    shortLabel: 'N',
  },
  {
    id: 'youtube.leanback.v4',
    title: 'YouTube',
    icon_url: '/api/icon/youtube.leanback.v4',
    removable: true,
    system: false,
    accent: '#FF0000',
    shortLabel: 'YT',
  },
  {
    id: 'amazon',
    title: 'Prime Video',
    icon_url: '/api/icon/amazon',
    removable: true,
    system: false,
    accent: '#00A8E1',
    shortLabel: 'PV',
  },
  {
    id: 'com.startv.hotstar',
    title: 'Hotstar',
    icon_url: '/api/icon/com.startv.hotstar',
    removable: true,
    system: false,
    accent: '#1F80E0',
    shortLabel: 'HS',
  },
  {
    id: 'com.jio.media.ondemand',
    title: 'JioCinema',
    icon_url: '/api/icon/com.jio.media.ondemand',
    removable: true,
    system: false,
    accent: '#D9008D',
    shortLabel: 'JC',
  },
  {
    id: 'com.sonyliv',
    title: 'SonyLIV',
    icon_url: '/api/icon/com.sonyliv',
    removable: true,
    system: false,
    accent: '#FF6D00',
    shortLabel: 'SL',
  },
  {
    id: 'com.webos.app.music',
    title: 'Music',
    icon_url: '/api/icon/com.webos.app.music',
    removable: false,
    system: true,
    accent: '#8B5CF6',
    shortLabel: 'MU',
  },
  {
    id: 'com.webos.app.photovideo',
    title: 'Photo & Video',
    icon_url: '/api/icon/com.webos.app.photovideo',
    removable: false,
    system: true,
    accent: '#10B981',
    shortLabel: 'PV',
  },
  {
    id: 'com.webos.app.browser',
    title: 'Web Browser',
    icon_url: '/api/icon/com.webos.app.browser',
    removable: false,
    system: true,
    accent: '#38BDF8',
    shortLabel: 'WB',
  },
];

const INITIAL_CHANNELS: Record<number, string> = {
  101: 'News 24 HD',
  102: 'Cinema World',
  103: 'Sports Prime HD',
  104: 'Discovery Science',
  105: 'Music Hits',
};

export function clampVolume(val: number): number {
  if (!Number.isFinite(val)) return 20;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9_.-]/g, '_');
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function parseYouTubeTarget(rawInput: string): YouTubeTarget | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  // Check for YouTube video ID in standard URLs: watch?v=, youtu.be/, shorts/, embed/, live/
  const urlPatterns = [
    /(?:youtube\.com\/watch\?(?:[^\s#]*&)?)v=([A-Za-z0-9_-]{11})/i,
    /(?:youtu\.be\/)([A-Za-z0-9_-]{11})/i,
    /(?:youtube\.com\/(?:shorts|embed|live)\/)([A-Za-z0-9_-]{11})/i,
  ];
  for (const re of urlPatterns) {
    const match = trimmed.match(re);
    if (match && match[1]) {
      const videoId = match[1];
      return {
        mode: 'video',
        videoId,
        contentTarget: `v=${videoId}`,
        label: `Video ${videoId}`,
      };
    }
  }

  return {
    mode: 'search',
    query: trimmed,
    contentTarget: `https://www.youtube.com/results?search_query=${encodeURIComponent(trimmed)}`,
    label: `Search "${trimmed}"`,
  };
}

export const BRAND_PROFILES: Record<TvBrand, { label: string; osDefault: string; protocol: string; pairingMode: 'prompt' | 'psk' | 'adb_or_pin' | 'pin' | 'none' }> = {
  lg: { label: 'LG', osDefault: 'webOS', protocol: 'SSAP WS :3000', pairingMode: 'prompt' },
  samsung: { label: 'Samsung', osDefault: 'Tizen OS', protocol: 'Tizen WS :8001', pairingMode: 'prompt' },
  roku: { label: 'Roku', osDefault: 'Roku OS', protocol: 'Roku ECP :8060', pairingMode: 'none' },
  sony: { label: 'Sony Bravia', osDefault: 'Google TV', protocol: 'Bravia PSK / IRCC', pairingMode: 'psk' },
  androidtv: { label: 'Android TV', osDefault: 'Google TV', protocol: 'ADB :5555 / Remote v2', pairingMode: 'adb_or_pin' },
  firetv: { label: 'Fire TV', osDefault: 'Fire OS', protocol: 'ADB :5555', pairingMode: 'adb_or_pin' },
  mitv: { label: 'Mi TV', osDefault: 'PatchWall / Android TV', protocol: 'ADB :5555 / Remote v2', pairingMode: 'adb_or_pin' },
  hisense: { label: 'Hisense', osDefault: 'VIDAA OS', protocol: 'VIDAA MQTT :36669', pairingMode: 'pin' },
  vizio: { label: 'Vizio', osDefault: 'SmartCast OS', protocol: 'SmartCast HTTPS :7345', pairingMode: 'pin' },
  philips: { label: 'Philips', osDefault: 'JointSPACE / Android TV', protocol: 'JointSPACE HTTP :1925', pairingMode: 'none' },
};

export function normalizeTvBrand(raw?: string): TvBrand {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'samsung' || s === 'tizen') return 'samsung';
  if (s === 'roku' || s === 'tcl') return 'roku';
  if (s === 'sony' || s === 'bravia') return 'sony';
  if (s === 'firetv' || s === 'fire' || s === 'amazon') return 'firetv';
  if (s === 'mitv' || s === 'mi' || s === 'xiaomi') return 'mitv';
  if (s === 'hisense' || s === 'vidaa') return 'hisense';
  if (s === 'vizio' || s === 'smartcast') return 'vizio';
  if (s === 'philips' || s === 'jointspace') return 'philips';
  if (s === 'androidtv' || s === 'android' || s === 'googletv') return 'androidtv';
  return 'lg';
}

export interface BrandWireCommand {
  brand: TvBrand;
  transport: 'ws' | 'http';
  endpoint: string;
  payload?: Record<string, unknown>;
}

export function buildBrandCommand(
  brand: TvBrand,
  action: string,
  params: Record<string, unknown> = {}
): BrandWireCommand {
  const key = String(params.key || params.name || '').toUpperCase();

  if (brand === 'samsung') {
    const keyMap: Record<string, string> = {
      UP: 'KEY_UP',
      DOWN: 'KEY_DOWN',
      LEFT: 'KEY_LEFT',
      RIGHT: 'KEY_RIGHT',
      ENTER: 'KEY_ENTER',
      OK: 'KEY_ENTER',
      BACK: 'KEY_RETURN',
      HOME: 'KEY_HOME',
      MUTE: 'KEY_MUTE',
      VOLUMEUP: 'KEY_VOLUP',
      VOLUMEDOWN: 'KEY_VOLDOWN',
      CHANNELUP: 'KEY_CHUP',
      CHANNELDOWN: 'KEY_CHDOWN',
      CH_UP: 'KEY_CHUP',
      CH_DOWN: 'KEY_CHDOWN',
      POWER: 'KEY_POWER',
    };
    const dataOfCmd =
      action === 'vol_up'
        ? 'KEY_VOLUP'
        : action === 'vol_down'
          ? 'KEY_VOLDOWN'
          : action === 'mute_toggle' || action === 'mute'
            ? 'KEY_MUTE'
            : action === 'power_off' || action === 'power_toggle'
              ? 'KEY_POWER'
              : keyMap[key] || `KEY_${key || 'ENTER'}`;
    return {
      brand,
      transport: 'ws',
      endpoint: '/api/v2/channels/samsung.remote.control',
      payload: {
        method: 'ms.remote.control',
        params: { Cmd: 'Click', DataOfCmd: dataOfCmd, Option: 'false', TypeOfRemote: 'SendRemoteKey' },
      },
    };
  }

  if (brand === 'roku') {
    const rokuKeyMap: Record<string, string> = {
      UP: 'Up',
      DOWN: 'Down',
      LEFT: 'Left',
      RIGHT: 'Right',
      ENTER: 'Select',
      OK: 'Select',
      BACK: 'Back',
      HOME: 'Home',
      MUTE: 'VolumeMute',
      VOLUMEUP: 'VolumeUp',
      VOLUMEDOWN: 'VolumeDown',
      PLAY: 'Play',
      PAUSE: 'Play',
    };
    if (action === 'youtube_launch') {
      const target = parseYouTubeTarget(String(params.query || ''));
      const qs = target?.videoId ? `?contentId=${encodeURIComponent(target.videoId)}` : '';
      return { brand, transport: 'http', endpoint: `/launch/837${qs}` };
    }
    const rk =
      action === 'vol_up'
        ? 'VolumeUp'
        : action === 'vol_down'
          ? 'VolumeDown'
          : action === 'mute_toggle' || action === 'mute'
            ? 'VolumeMute'
            : action === 'power_off'
              ? 'PowerOff'
              : rokuKeyMap[key] || 'Select';
    return { brand, transport: 'http', endpoint: `/keypress/${rk}` };
  }

  if (brand === 'sony') {
    if (action === 'vol_up' || action === 'vol_down' || action === 'vol_set') {
      return {
        brand,
        transport: 'http',
        endpoint: '/sony/audio',
        payload: {
          method: 'setAudioVolume',
          params: [{ target: 'speaker', volume: action === 'vol_up' ? '+1' : action === 'vol_down' ? '-1' : String(params.value ?? 20) }],
          id: 1,
          version: '1.0',
        },
      };
    }
    return {
      brand,
      transport: 'http',
      endpoint: '/sony/IRCC',
      payload: { key: key || action.toUpperCase() },
    };
  }

  if (brand === 'androidtv' || brand === 'firetv' || brand === 'mitv') {
    const adbMap: Record<string, string> = {
      UP: 'KEYCODE_DPAD_UP',
      DOWN: 'KEYCODE_DPAD_DOWN',
      LEFT: 'KEYCODE_DPAD_LEFT',
      RIGHT: 'KEYCODE_DPAD_RIGHT',
      ENTER: 'KEYCODE_DPAD_CENTER',
      OK: 'KEYCODE_DPAD_CENTER',
      BACK: 'KEYCODE_BACK',
      HOME: 'KEYCODE_HOME',
      VOLUMEUP: 'KEYCODE_VOLUME_UP',
      VOLUMEDOWN: 'KEYCODE_VOLUME_DOWN',
      MUTE: 'KEYCODE_VOLUME_MUTE',
    };
    const code =
      action === 'vol_up'
        ? 'KEYCODE_VOLUME_UP'
        : action === 'vol_down'
          ? 'KEYCODE_VOLUME_DOWN'
          : action === 'mute_toggle'
            ? 'KEYCODE_VOLUME_MUTE'
            : adbMap[key] || 'KEYCODE_DPAD_CENTER';
    return { brand, transport: 'ws', endpoint: 'adb://5555/shell', payload: { keycode: code } };
  }

  if (brand === 'hisense') {
    const vidaaMap: Record<string, string> = {
      UP: 'KEY_UP',
      DOWN: 'KEY_DOWN',
      LEFT: 'KEY_LEFT',
      RIGHT: 'KEY_RIGHT',
      ENTER: 'KEY_RETURNS',
      OK: 'KEY_OK',
      BACK: 'KEY_RETURNS',
      HOME: 'KEY_HOME',
      MUTE: 'KEY_MUTE',
      VOLUMEUP: 'KEY_VOLUMEUP',
      VOLUMEDOWN: 'KEY_VOLUMEDOWN',
    };
    const vk =
      action === 'vol_up'
        ? 'KEY_VOLUMEUP'
        : action === 'vol_down'
          ? 'KEY_VOLUMEDOWN'
          : action === 'mute_toggle'
            ? 'KEY_MUTE'
            : action === 'power_off'
              ? 'KEY_POWER'
              : vidaaMap[key] || 'KEY_OK';
    return { brand, transport: 'ws', endpoint: 'mqtt://36669/remoteapp/tv/remote_service', payload: { key: vk } };
  }

  // Default: LG webOS SSAP
  if (action === 'youtube_launch') {
    const target = parseYouTubeTarget(String(params.query || ''));
    return {
      brand: 'lg',
      transport: 'ws',
      endpoint: 'ssap://system.launcher/launch',
      payload: { id: 'youtube.leanback.v4', params: { contentTarget: target?.contentTarget || '' } },
    };
  }
  if (action === 'picture_setting') {
    return {
      brand: 'lg',
      transport: 'ws',
      endpoint: 'ssap://settings/setSystemSettings',
      payload: { category: 'picture', settings: params.settings || { [String(params.key || 'backlight')]: Number(params.value ?? 80) } },
    };
  }
  return {
    brand: 'lg',
    transport: 'ws',
    endpoint: action === 'vol_up' ? 'ssap://audio/volumeUp' : action === 'vol_down' ? 'ssap://audio/volumeDown' : 'ssap://com.webos.service.networkinput/button',
    payload: { action, ...params },
  };
}

export class VirtualLgTvController {
  private host: string;
  private mac: string;
  private brand: TvBrand;
  private brandLabel: string;
  private protocol: string;
  private model: string;
  private webos: string;
  private connected: boolean;
  private power: 'on' | 'off';
  private screen: 'on' | 'off';
  private volume: number;
  private muted: boolean;
  private appId: string;
  private channelNum: number;
  private sound: string;
  private notifyEnabled: boolean;
  private lastError: string;
  private lastSeen: number;
  private lastKey: string;
  private lastToast: string;
  private typedBuffer: string;
  private dialBuffer: string;
  private dialUpdatedAt: number;
  private pointerX: number;
  private pointerY: number;
  private pictureMode: string;
  private soundMode: string;
  private pictureSettings: PictureSettings;
  private sleepTimerEnd: number | null;
  private imeActive: boolean;
  private imeSessionId: number;
  private imeContentType: ImeContentType;
  private imeSource: 'tv_auto' | 'manual' | 'app_search';
  private apps: Map<string, TvAppInfo>;
  private sources: TvSourceInfo[];
  private knownTvs: Map<string, DiscoveredTv>;
  private lanUrl: string;

  constructor(options?: { host?: string; port?: number }) {
    const initialHost = options?.host || '192.168.1.2';
    const port = options?.port || 3000;
    this.host = initialHost;
    this.mac = 'A8:23:FE:4C:19:B2';
    this.brand = 'lg';
    this.brandLabel = 'LG';
    this.protocol = BRAND_PROFILES.lg.protocol;
    this.model = '32LM636BPTB';
    this.webos = 'webOS 4.5';
    this.connected = true;
    this.power = 'on';
    this.screen = 'on';
    this.volume = 20;
    this.muted = false;
    this.appId = 'com.webos.app.livetv';
    this.channelNum = 103;
    this.sound = 'tv_speaker';
    this.notifyEnabled = false;
    this.lastError = '';
    this.lastSeen = Math.floor(Date.now() / 1000);
    this.lastKey = '';
    this.lastToast = '';
    this.typedBuffer = '';
    this.dialBuffer = '';
    this.dialUpdatedAt = 0;
    this.pointerX = 960;
    this.pointerY = 540;
    this.pictureMode = 'cinema';
    this.soundMode = 'cinema';
    this.pictureSettings = {
      backlight: 80,
      contrast: 85,
      brightness: 50,
      color: 55,
      sharpness: 20,
    };
    this.sleepTimerEnd = null;
    this.imeActive = false;
    this.imeSessionId = 0;
    this.imeContentType = 'text';
    this.imeSource = 'tv_auto';
    this.lanUrl = `http://localhost:${port}`;
    this.apps = new Map(DEFAULT_APPS.map((a) => [a.id, { ...a }]));
    this.sources = DEFAULT_SOURCES.map((s) => ({ ...s }));
    this.knownTvs = new Map([
      [
        initialHost,
        {
          ip: initialHost,
          paired: true,
          active: true,
          name: 'LG 32LM636BPTB',
          mac: 'A8:23:FE:4C:19:B2',
          brand: 'lg',
          brand_label: 'LG',
          protocol: BRAND_PROFILES.lg.protocol,
          model: '32LM636BPTB',
          webos: 'webOS 4.5',
        },
      ],
      [
        '192.168.1.14',
        {
          ip: '192.168.1.14',
          paired: true,
          active: false,
          name: 'LG OLED55C2 (Living Room)',
          mac: '7C:1C:4E:88:21:0F',
          brand: 'lg',
          brand_label: 'LG',
          protocol: BRAND_PROFILES.lg.protocol,
          model: 'OLED55C2',
          webos: 'webOS 22',
        },
      ],
      [
        '192.168.1.31',
        {
          ip: '192.168.1.31',
          paired: true,
          active: false,
          name: 'Samsung QN55Q80C (Bedroom)',
          mac: 'CC:6E:A4:3B:92:10',
          brand: 'samsung',
          brand_label: 'Samsung',
          protocol: BRAND_PROFILES.samsung.protocol,
          model: 'QN55Q80C',
          webos: 'Tizen OS 7.0',
        },
      ],
      [
        '192.168.1.44',
        {
          ip: '192.168.1.44',
          paired: true,
          active: false,
          name: 'Roku TCL 65R655 (Studio)',
          mac: 'D8:31:34:61:4A:2E',
          brand: 'roku',
          brand_label: 'Roku',
          protocol: BRAND_PROFILES.roku.protocol,
          model: 'TCL 65R655',
          webos: 'Roku OS 12.5',
        },
      ],
      [
        '192.168.1.52',
        {
          ip: '192.168.1.52',
          paired: false,
          active: false,
          name: 'Sony Bravia XR-65A80L (Lounge)',
          mac: 'AC:9B:0A:77:5D:88',
          brand: 'sony',
          brand_label: 'Sony',
          protocol: BRAND_PROFILES.sony.protocol,
          model: 'XR-65A80L',
          webos: 'Google TV 12',
        },
      ],
    ]);
  }

  private resolveAppTitle(id: string): string {
    const app = this.apps.get(id);
    if (app) return app.title;
    const src = this.sources.find((s) => s.appId === id || s.id === id);
    if (src) return src.label;
    if (id === 'com.webos.app.discovery') return 'TV App Store';
    if (id === 'com.webos.app.homeconnect') return 'Home Dashboard';
    if (id === 'com.webos.app.miracast') return 'Screen Share';
    return id || 'Live TV';
  }

  public snapshot(): TvSnapshot {
    const chName = INITIAL_CHANNELS[this.channelNum] || `Channel ${this.channelNum}`;
    return {
      connected: this.connected,
      power: this.connected ? this.power : 'off',
      screen: this.connected ? this.screen : 'off',
      volume: this.volume,
      muted: this.muted,
      app_id: this.appId,
      app: this.resolveAppTitle(this.appId),
      ch_num: String(this.channelNum),
      ch_name: chName,
      channel: `${this.channelNum} ${chName}`,
      sound: this.sound,
      brand: this.brand,
      brand_label: this.brandLabel,
      protocol: this.protocol,
      model: this.model,
      webos: this.webos,
      notify_enabled: this.notifyEnabled,
      host: this.host,
      mac: this.mac,
      detecting: false,
      last_error: this.lastError,
      last_seen: this.lastSeen,
      lan_url: this.lanUrl,
      has_apk: false,
      last_key: this.lastKey,
      last_toast: this.lastToast,
      picture_mode: this.pictureMode,
      sound_mode: this.soundMode,
      picture_settings: { ...this.pictureSettings },
      sleep_timer_end: this.sleepTimerEnd,
      ime_active: this.imeActive,
      ime_session_id: this.imeSessionId,
      ime_content_type: this.imeContentType,
      ime_app_title: this.resolveAppTitle(this.appId),
      ime_source: this.imeSource,
    };
  }

  public setImeFocus(
    focused: boolean,
    options?: {
      contentType?: string;
      source?: 'tv_auto' | 'manual' | 'app_search';
      appId?: string;
    }
  ): TvSnapshot {
    if (options?.appId && options.appId.trim()) {
      this.appId = options.appId.trim();
    }
    if (focused) {
      if (!this.imeActive || (options?.contentType && normalizeImeContentType(options.contentType, this.appId) !== this.imeContentType)) {
        this.imeSessionId += 1;
      }
      this.imeActive = true;
      this.imeContentType = normalizeImeContentType(options?.contentType, this.appId);
      this.imeSource = options?.source || 'tv_auto';
    } else {
      this.imeActive = false;
    }
    this.lastSeen = Math.floor(Date.now() / 1000);
    return this.snapshot();
  }

  public getMeta() {
    const apps = Array.from(this.apps.values())
      .map((a) => ({
        id: a.id,
        title: a.title,
        icon_url: a.icon_url,
        removable: a.removable,
        system: a.system,
      }))
      .sort((a, b) => a.title.localeCompare(b.title));

    return {
      ok: true,
      brand: this.brand,
      brand_label: this.brandLabel,
      protocol: this.protocol,
      model: this.model,
      host: this.host,
      mac: this.mac,
      apps,
      sources: this.sources,
      sound_outputs: DEFAULT_SOUND_OUTPUTS,
    };
  }

  public listTvs() {
    const tvs = Array.from(this.knownTvs.values()).map((t) => ({
      ip: t.ip,
      paired: t.paired,
      active: t.ip === this.host,
      name: t.name,
      mac: t.mac,
      brand: t.brand,
      brand_label: t.brand_label,
      protocol: t.protocol,
      model: t.model,
      webos: t.webos,
      discovery_protocol: t.discovery_protocol,
      service_type: t.service_type,
      hostname: t.hostname,
      port: t.port,
      rtt_ms: t.rtt_ms,
    }));
    return {
      ok: true,
      tvs,
      active_host: this.host,
    };
  }

  public discover(host?: string, _pair = false, brandInput?: string) {
    const cleanHost = (host || '').trim();
    if (cleanHost) {
      const existing = this.knownTvs.get(cleanHost);
      if (existing) {
        if (brandInput) {
          const b = normalizeTvBrand(brandInput);
          existing.brand = b;
          existing.brand_label = BRAND_PROFILES[b].label;
          existing.protocol = BRAND_PROFILES[b].protocol;
        }
        this.host = existing.ip;
        this.mac = existing.mac;
        this.brand = existing.brand;
        this.brandLabel = existing.brand_label;
        this.protocol = existing.protocol;
        this.model = existing.model;
        this.webos = existing.webos;
      } else {
        const b = normalizeTvBrand(brandInput);
        const profile = BRAND_PROFILES[b];
        this.host = cleanHost;
        this.mac = '00:E0:91:5A:10:01';
        this.brand = b;
        this.brandLabel = profile.label;
        this.protocol = profile.protocol;
        this.model = `${profile.label} Smart TV`;
        this.webos = profile.osDefault;
        this.knownTvs.set(cleanHost, {
          ip: cleanHost,
          paired: true,
          active: true,
          name: `${profile.label} Smart TV (${cleanHost})`,
          mac: this.mac,
          brand: b,
          brand_label: profile.label,
          protocol: profile.protocol,
          model: this.model,
          webos: this.webos,
        });
      }
      for (const [ip, item] of this.knownTvs.entries()) {
        item.active = ip === this.host;
      }
    }
    this.connected = true;
    this.power = 'on';
    this.screen = 'on';
    this.lastSeen = Math.floor(Date.now() / 1000);
    return {
      ok: true,
      host: this.host,
      state: this.snapshot(),
    };
  }

  public setTvPaired(host: string, paired: boolean, brand?: TvBrand) {
    const cleanHost = (host || this.host).trim();
    const existing = this.knownTvs.get(cleanHost);
    if (existing) {
      existing.paired = paired;
      if (brand) {
        existing.brand = brand;
        existing.brand_label = BRAND_PROFILES[brand].label;
        existing.protocol = BRAND_PROFILES[brand].protocol;
        if (cleanHost === this.host) {
          this.brand = brand;
          this.brandLabel = existing.brand_label;
          this.protocol = existing.protocol;
        }
      }
    }
    return this.snapshot();
  }

  public upsertScannedTv(params: {
    ip: string;
    brand: TvBrand;
    name: string;
    model: string;
    webos: string;
    discovery_protocol: 'SSDP' | 'mDNS' | 'SSDP + mDNS';
    service_type: string;
    hostname?: string;
    port?: number;
    mac?: string;
    rtt_ms?: number;
    paired: boolean;
  }) {
    const cleanIp = params.ip.trim();
    if (!cleanIp) return;
    const b = normalizeTvBrand(params.brand);
    const profile = BRAND_PROFILES[b];
    const existing = this.knownTvs.get(cleanIp);
    if (existing) {
      existing.discovery_protocol = params.discovery_protocol;
      existing.service_type = params.service_type;
      existing.rtt_ms = params.rtt_ms;
      if (params.hostname) existing.hostname = params.hostname;
      if (params.port) existing.port = params.port;
      if (params.mac) existing.mac = params.mac;
      return;
    }
    this.knownTvs.set(cleanIp, {
      ip: cleanIp,
      paired: params.paired,
      active: cleanIp === this.host,
      name: params.name || `${profile.label} Smart TV (${cleanIp})`,
      mac: params.mac || '00:E0:91:5A:10:02',
      brand: b,
      brand_label: profile.label,
      protocol: profile.protocol,
      model: params.model || `${profile.label} Smart TV`,
      webos: params.webos || profile.osDefault,
      discovery_protocol: params.discovery_protocol,
      service_type: params.service_type,
      hostname: params.hostname,
      port: params.port,
      rtt_ms: params.rtt_ms,
    });
  }

  public applyAction(payload: ActionPayload): ActionResult {
    const a = payload.action;
    this.lastSeen = Math.floor(Date.now() / 1000);

    switch (a) {
      case 'power_on':
      case 'wol':
        this.connected = true;
        this.power = 'on';
        this.screen = 'on';
        return { ok: true, wol_sent: true, state: this.snapshot() };

      case 'power_off':
        this.power = 'off';
        this.screen = 'off';
        this.sleepTimerEnd = null;
        this.imeActive = false;
        return { ok: true, state: this.snapshot() };

      case 'power_toggle':
        if (this.power === 'on') {
          this.power = 'off';
          this.screen = 'off';
          this.sleepTimerEnd = null;
          this.imeActive = false;
          return { ok: true, state: this.snapshot() };
        }
        this.connected = true;
        this.power = 'on';
        this.screen = 'on';
        return { ok: true, wol_sent: true, state: this.snapshot() };

      case 'vol_up':
        this.volume = clampVolume(this.volume + 1);
        this.muted = false;
        return { ok: true, volume: this.volume };

      case 'vol_down':
        this.volume = clampVolume(this.volume - 1);
        return { ok: true, volume: this.volume };

      case 'vol_set': {
        const val = clampVolume(Number(payload.value ?? 20));
        this.volume = val;
        if (val > 0) this.muted = false;
        return { ok: true, volume: val };
      }

      case 'mute':
        this.muted = Boolean(payload.value ?? true);
        return { ok: true };

      case 'mute_toggle':
        this.muted = !this.muted;
        return { ok: true };

      case 'ch_up':
        this.appId = 'com.webos.app.livetv';
        this.channelNum = Math.min(999, this.channelNum + 1);
        return { ok: true };

      case 'ch_down':
        this.appId = 'com.webos.app.livetv';
        this.channelNum = Math.max(1, this.channelNum - 1);
        return { ok: true };

      case 'ch_dial': {
        const digits = String(payload.number ?? '').replace(/[^0-9]/g, '');
        if (digits) {
          this.appId = 'com.webos.app.livetv';
          this.channelNum = Math.max(1, Math.min(999, Number(digits)));
        }
        return { ok: true };
      }

      case 'key': {
        const keyName = String(payload.name || payload.key || '').trim().toUpperCase();
        this.lastKey = keyName;
        if (keyName === 'CHANNELUP' || keyName === 'CH_UP') {
          this.appId = 'com.webos.app.livetv';
          this.channelNum = Math.min(999, this.channelNum + 1);
        } else if (keyName === 'CHANNELDOWN' || keyName === 'CH_DOWN') {
          this.appId = 'com.webos.app.livetv';
          this.channelNum = Math.max(1, this.channelNum - 1);
        } else if (keyName === 'VOLUMEUP') {
          this.volume = clampVolume(this.volume + 1);
          this.muted = false;
        } else if (keyName === 'VOLUMEDOWN') {
          this.volume = clampVolume(this.volume - 1);
        } else if (keyName === 'MUTE') {
          this.muted = !this.muted;
        } else if (keyName === 'HOME') {
          this.appId = 'com.webos.app.homeconnect';
          this.imeActive = false;
        } else if (keyName === 'SEARCH') {
          this.setImeFocus(true, { contentType: 'search', source: 'tv_auto' });
        } else if (/^[0-9]$/.test(keyName)) {
          const nowMs = Date.now();
          if (nowMs - this.dialUpdatedAt > 2000 || this.dialBuffer.length >= 3) {
            this.dialBuffer = '';
          }
          this.dialBuffer += keyName;
          this.dialUpdatedAt = nowMs;
          const parsed = Number(this.dialBuffer);
          if (parsed >= 1 && parsed <= 999) {
            this.appId = 'com.webos.app.livetv';
            this.channelNum = parsed;
          }
        }
        return { ok: true };
      }

      case 'play':
      case 'pause':
      case 'play_pause':
      case 'stop':
      case 'rewind':
      case 'fast_forward':
        this.lastKey = a.toUpperCase();
        return { ok: true };

      case 'screen_off':
        this.screen = 'off';
        return { ok: true };

      case 'screen_on':
        this.screen = 'on';
        return { ok: true };

      case 'type_text': {
        const text = String(payload.text ?? '');
        this.typedBuffer += text;
        this.lastToast = `Typed: ${text}`;
        return { ok: true };
      }

      case 'delete_char': {
        const count = Math.max(1, Number(payload.count ?? 1));
        this.typedBuffer = this.typedBuffer.slice(0, Math.max(0, this.typedBuffer.length - count));
        return { ok: true };
      }

      case 'sound_output': {
        const out = String(payload.output || payload.value || '').trim();
        if (out) this.sound = out;
        return { ok: true };
      }

      case 'input': {
        const inputId = String(payload.id || '').trim();
        const found = this.sources.find((s) => s.id === inputId || s.appId === inputId);
        this.appId = found ? found.appId : inputId || this.appId;
        return { ok: true };
      }

      case 'app': {
        const id = String(payload.id || '').trim();
        if (id) this.appId = id;
        return { ok: true };
      }

      case 'close_app': {
        const id = String(payload.id || '').trim();
        if (id && this.appId === id) {
          this.appId = 'com.webos.app.livetv';
        }
        return { ok: true };
      }

      case 'store':
        this.appId = 'com.webos.app.discovery';
        return { ok: true };

      case 'manage':
        this.appId = 'com.webos.app.homeconnect';
        return { ok: true };

      case 'screenshare':
        this.appId = 'com.webos.app.miracast';
        return { ok: true };

      case 'open_url': {
        const target = String(payload.url || '').trim();
        if (target) {
          this.appId = 'com.webos.app.browser';
          this.lastToast = `Opened: ${target}`;
        }
        return { ok: true };
      }

      case 'message':
        this.lastToast = String(payload.text || '');
        return { ok: true };

      case 'uninstall': {
        const id = String(payload.id || '').trim();
        const title = String(payload.title || this.resolveAppTitle(id));
        const info = this.apps.get(id);
        if (info && !info.removable) {
          return {
            ok: false,
            status: 400,
            error: `'${title}' is a protected system app and cannot be uninstalled.`,
          };
        }
        if (info) {
          this.apps.delete(id);
          if (this.appId === id) this.appId = 'com.webos.app.livetv';
          return {
            ok: true,
            method: 'direct',
            message: `'${title}' uninstalled successfully.`,
          };
        }
        return {
          ok: true,
          method: 'guided',
          message: `Opened Home Dashboard on TV. Tap Edit to confirm removing '${title}'.`,
        };
      }

      case 'youtube_launch': {
        const raw = String(payload.query || payload.url || payload.text || '').trim();
        const parsed = parseYouTubeTarget(raw);
        if (!parsed) {
          return { ok: false, status: 400, error: 'Missing YouTube URL or search query' };
        }
        this.appId = 'youtube.leanback.v4';
        this.lastToast = `YouTube: ${parsed.label}`;
        return {
          ok: true,
          message: this.lastToast,
          target: parsed,
          state: this.snapshot(),
        };
      }

      case 'picture_setting': {
        const validKeys: Array<keyof PictureSettings> = [
          'backlight',
          'contrast',
          'brightness',
          'color',
          'sharpness',
        ];
        let updated = false;
        if (payload.settings && typeof payload.settings === 'object') {
          for (const k of validKeys) {
            if (payload.settings[k] !== undefined) {
              this.pictureSettings[k] = clampVolume(Number(payload.settings[k]));
              updated = true;
            }
          }
        }
        if (payload.key && validKeys.includes(payload.key as keyof PictureSettings)) {
          const k = payload.key as keyof PictureSettings;
          this.pictureSettings[k] = clampVolume(Number(payload.value ?? this.pictureSettings[k]));
          updated = true;
        }
        if (!updated) {
          return { ok: false, status: 400, error: 'Invalid picture setting key' };
        }
        this.lastToast = `Picture updated`;
        return { ok: true, state: this.snapshot() };
      }

      case 'picture_mode': {
        const mode = String(payload.mode || payload.value || 'cinema').trim();
        this.pictureMode = mode || 'cinema';
        this.lastToast = `Picture Mode: ${this.pictureMode}`;
        return { ok: true, state: this.snapshot() };
      }

      case 'sound_mode': {
        const mode = String(payload.mode || payload.value || 'cinema').trim();
        this.soundMode = mode || 'cinema';
        this.lastToast = `Sound Mode: ${this.soundMode}`;
        return { ok: true, state: this.snapshot() };
      }

      case 'sleep_timer': {
        const mins = Number(payload.minutes ?? payload.value ?? 0);
        if (Number.isFinite(mins) && mins > 0) {
          const clampedMins = Math.min(360, Math.round(mins));
          this.sleepTimerEnd = Date.now() + clampedMins * 60_000;
          this.lastToast = `Sleep timer set for ${clampedMins}m`;
        } else {
          this.sleepTimerEnd = null;
          this.lastToast = 'Sleep timer off';
        }
        return { ok: true, state: this.snapshot() };
      }

      case 'ime_toggle': {
        const nextActive = payload.active !== undefined ? Boolean(payload.active) : !this.imeActive;
        const state = this.setImeFocus(nextActive, {
          contentType: payload.contentType,
          source: 'manual',
        });
        return { ok: true, state };
      }

      case 'ime_focus': {
        const focused = Boolean(payload.focused ?? payload.active ?? true);
        const src =
          payload.source === 'manual' || payload.source === 'app_search'
            ? payload.source
            : 'tv_auto';
        const state = this.setImeFocus(focused, {
          contentType: payload.contentType,
          source: src,
          appId: typeof payload.app === 'string' && payload.app.trim() ? payload.app.trim() : undefined,
        });
        return { ok: true, state };
      }

      case 'ime_enter': {
        this.typedBuffer = '';
        this.lastKey = 'ENTER';
        this.lastToast = 'Submitted TV Text Input';
        return { ok: true, state: this.snapshot() };
      }

      case 'ime_clear': {
        this.typedBuffer = '';
        this.lastToast = 'Cleared TV Text Field';
        return { ok: true, state: this.snapshot() };
      }

      default:
        return { ok: false, status: 400, error: 'unknown action' };
    }
  }

  public applyMouse(payload: MousePayload): { ok: boolean; status?: number; error?: string; x?: number; y?: number } {
    const op = payload.op;
    if (op === 'move' || op === 'drag') {
      const dx = Number(payload.dx ?? 0);
      const dy = Number(payload.dy ?? 0);
      this.pointerX = Math.max(0, Math.min(1920, this.pointerX + dx));
      this.pointerY = Math.max(0, Math.min(1080, this.pointerY + dy));
      return { ok: true, x: this.pointerX, y: this.pointerY };
    }
    if (op === 'center') {
      this.pointerX = 960;
      this.pointerY = 540;
      return { ok: true, x: this.pointerX, y: this.pointerY };
    }
    if (op === 'click' || op === 'scroll' || op === 'swipe' || op === 'back') {
      return { ok: true, x: this.pointerX, y: this.pointerY };
    }
    return { ok: false, status: 400, error: 'bad op' };
  }

  public setNotifyEnabled(enabled: boolean) {
    this.notifyEnabled = Boolean(enabled);
    return { ok: true, notify_enabled: this.notifyEnabled };
  }

  public sendNotification(text: string) {
    if (!this.notifyEnabled) {
      return { ok: true, skipped: true, reason: 'notifications disabled' };
    }
    this.lastToast = text;
    return { ok: true };
  }

  public renderAppIconSvg(appId: string): string {
    const app = this.apps.get(appId);
    const accent = app?.accent || '#00E5FF';
    const label = escapeXml(app?.shortLabel || appId.slice(0, 2).toUpperCase());
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${accent}"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#g)"/>
  <text x="32" y="40" text-anchor="middle" fill="#ffffff" font-family="Inter, Arial, sans-serif" font-weight="800" font-size="24">${label}</text>
</svg>`;
  }

  public renderScreenPreviewSvg(): string {
    const snap = this.snapshot();
    const statusText = snap.power === 'off' ? 'STANDBY' : snap.screen === 'off' ? 'AUDIO ONLY' : snap.app;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#090d18"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
  </defs>
  <rect width="960" height="540" fill="url(#bg)"/>
  <text x="480" y="235" text-anchor="middle" fill="#00E5FF" font-family="Inter, sans-serif" font-size="22" font-weight="700">${escapeXml(snap.brand_label)} ${escapeXml(snap.model)} • ${escapeXml(snap.webos)}</text>
  <text x="480" y="295" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-size="48" font-weight="800">${escapeXml(statusText)}</text>
  <text x="480" y="345" text-anchor="middle" fill="#94a3b8" font-family="monospace" font-size="20">Vol ${snap.volume}${snap.muted ? ' (Muted)' : ''} • Ch ${escapeXml(snap.ch_num)} • ${escapeXml(snap.host)}</text>
</svg>`;
  }
}
