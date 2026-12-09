import { getTvFeatureCapabilities } from './tvFeatureCapabilities.ts';

export interface LiveTvAppItem {
  id: string;
  name: string;
  category: 'streaming' | 'live' | 'system' | 'music';
  accent: string;
  iconHint?: string;
}

export interface LiveTvChannelItem {
  number: string;
  name: string;
  category: string;
  hd: boolean;
}

export interface BrandProState {
  samsungArtMode: {
    mode: 'tv_mode' | 'art_mode' | 'ambient_mode';
    matte: 'none' | 'modern_warm' | 'shadowbox_polar' | 'flexible_neutral';
    brightness: number;
    slideshowMinutes: number;
    artworkTitle: string;
  };
  philipsAmbilight: {
    style: 'follow_video' | 'follow_audio' | 'lounge_static' | 'off';
    colorHex: string;
    brightness: number;
  };
  sonyDualAudio: {
    speakerVolume: number;
    headphoneVolume: number;
    pictureMute: boolean;
    ecoMode: 'off' | 'low' | 'high';
  };
  lgGameOptimizer: {
    gameOptimizer: boolean;
    eyeComfort: boolean;
    oledCarePixelShift: boolean;
  };
  vizioSmartCast: {
    paired: boolean;
    pinVerifiedAt: number | null;
    picturePreset: 'Calibrated Dark' | 'Vivid' | 'Game' | 'Standard';
  };
  rokuPro: {
    lastFindRemoteAt: number | null;
    devScreenshotReady: boolean;
  };
}

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const FOUR_DIGIT_PIN_RE = /^\d{4}$/;

function escapeSvgText(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getDynamicAppsForBrand(brand: string): LiveTvAppItem[] {
  const b = String(brand || 'lg').trim().toLowerCase();
  if (b === 'roku' || b === 'tcl') {
    return [
      { id: '12', name: 'Netflix', category: 'streaming', accent: '#E50914', iconHint: '/query/icon/12' },
      { id: '837', name: 'YouTube', category: 'streaming', accent: '#FF0000', iconHint: '/query/icon/837' },
      { id: '13', name: 'Prime Video', category: 'streaming', accent: '#00A8E1', iconHint: '/query/icon/13' },
      { id: '291097', name: 'Disney+', category: 'streaming', accent: '#113CCF', iconHint: '/query/icon/291097' },
      { id: '151908', name: 'The Roku Channel', category: 'live', accent: '#6C3C97', iconHint: '/query/icon/151908' },
      { id: '22297', name: 'Spotify', category: 'music', accent: '#1DB954', iconHint: '/query/icon/22297' },
    ];
  }
  if (b === 'samsung') {
    return [
      { id: '11101200001', name: 'Netflix', category: 'streaming', accent: '#E50914' },
      { id: '111299001912', name: 'YouTube', category: 'streaming', accent: '#FF0000' },
      { id: '3201512006785', name: 'Prime Video', category: 'streaming', accent: '#00A8E1' },
      { id: '3201901017640', name: 'Disney+ Hotstar', category: 'streaming', accent: '#113CCF' },
      { id: '3201710015037', name: 'Samsung TV Plus', category: 'live', accent: '#1428A0' },
      { id: '3201606009684', name: 'Spotify', category: 'music', accent: '#1DB954' },
    ];
  }
  if (b === 'androidtv' || b === 'googletv' || b === 'firetv' || b === 'mitv') {
    return [
      { id: 'com.google.android.youtube.tv', name: 'YouTube TV', category: 'streaming', accent: '#FF0000' },
      { id: 'com.netflix.ninja', name: 'Netflix', category: 'streaming', accent: '#E50914' },
      { id: 'com.amazon.amazonvideo.livingroom', name: 'Prime Video', category: 'streaming', accent: '#00A8E1' },
      { id: 'in.startv.hotstar', name: 'JioHotstar', category: 'streaming', accent: '#0F62FE' },
      { id: 'com.spotify.tv.android', name: 'Spotify', category: 'music', accent: '#1DB954' },
      { id: 'com.android.tv.settings', name: 'TV Settings', category: 'system', accent: '#64748B' },
    ];
  }
  return [
    { id: 'youtube.leanback.v4', name: 'YouTube', category: 'streaming', accent: '#FF0000' },
    { id: 'netflix', name: 'Netflix', category: 'streaming', accent: '#E50914' },
    { id: 'amazon', name: 'Prime Video', category: 'streaming', accent: '#00A8E1' },
    { id: 'com.disney.disneyplus-prod', name: 'Disney+ Hotstar', category: 'streaming', accent: '#113CCF' },
    { id: 'com.webos.app.livetv', name: 'Live TV Tuner', category: 'live', accent: '#0A84FF' },
    { id: 'com.webos.app.browser', name: 'Web Browser', category: 'system', accent: '#38BDF8' },
  ];
}

export function getLiveChannelsForBrand(brand: string): LiveTvChannelItem[] {
  const b = String(brand || 'lg').trim().toLowerCase();
  const base: LiveTvChannelItem[] = [
    { number: '101', name: 'News 24 HD', category: 'News', hd: true },
    { number: '104', name: 'Sports Arena 1', category: 'Sports', hd: true },
    { number: '108', name: 'Cinema Premiere', category: 'Movies', hd: true },
    { number: '112', name: 'Discovery Nature', category: 'Documentary', hd: true },
    { number: '120', name: 'Music Hits Live', category: 'Music', hd: true },
    { number: '135', name: 'Kids & Family', category: 'Kids', hd: false },
  ];
  if (b === 'samsung') {
    base[0] = { number: '1001', name: 'Samsung TV Plus News', category: 'FAST', hd: true };
  } else if (b === 'roku' || b === 'tcl') {
    base[0] = { number: '201', name: 'Roku Live News', category: 'FAST', hd: true };
  } else if (b === 'vizio') {
    base[0] = { number: '301', name: 'WatchFree+ Cinema', category: 'FAST', hd: true };
  }
  return base;
}

export function renderTvSnapshotSvg(params: {
  brandLabel: string;
  model: string;
  host: string;
  activeApp: string;
  channel: string;
  volume: number;
  muted: boolean;
  pictureMode: string;
}): string {
  const title = escapeSvgText(`${params.brandLabel} ${params.model}`);
  const source = escapeSvgText(params.activeApp || 'Live TV');
  const ch = escapeSvgText(params.channel || 'HDMI 1');
  const host = escapeSvgText(params.host || 'LAN');
  const pic = escapeSvgText(params.pictureMode || 'Cinema');
  const volLabel = params.muted ? 'MUTED' : `VOL ${Math.max(0, Math.min(100, Math.round(params.volume)))}%`;
  const ts = escapeSvgText(new Date().toLocaleTimeString());

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b1222"/>
      <stop offset="50%" stop-color="#15233d"/>
      <stop offset="100%" stop-color="#0d172a"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>
  </defs>
  <rect width="960" height="540" fill="url(#bg)"/>
  <rect x="36" y="36" width="888" height="468" rx="22" fill="#090d16" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
  <rect x="36" y="36" width="888" height="6" rx="3" fill="url(#accent)"/>
  <text x="68" y="96" fill="#38bdf8" font-family="system-ui,sans-serif" font-size="16" font-weight="700" letter-spacing="2">LIVE TV SNAPSHOT · ${host}</text>
  <text x="68" y="168" fill="#ffffff" font-family="system-ui,sans-serif" font-size="44" font-weight="800">${source}</text>
  <text x="68" y="216" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="22">${title} · ${ch}</text>
  <rect x="68" y="270" width="240" height="84" rx="14" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.1)"/>
  <text x="88" y="302" fill="#94a3b8" font-family="monospace" font-size="14">AUDIO OUTPUT</text>
  <text x="88" y="336" fill="#34d399" font-family="monospace" font-size="24" font-weight="700">${volLabel}</text>
  <rect x="330" y="270" width="240" height="84" rx="14" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.1)"/>
  <text x="350" y="302" fill="#94a3b8" font-family="monospace" font-size="14">PICTURE PRESET</text>
  <text x="350" y="336" fill="#e2e8f0" font-family="monospace" font-size="24" font-weight="700">${pic}</text>
  <text x="68" y="468" fill="#64748b" font-family="monospace" font-size="15">Captured ${ts} · Local LAN Preview</text>
</svg>`;
}

export class BrandProStudioController {
  private state: BrandProState = {
    samsungArtMode: {
      mode: 'tv_mode',
      matte: 'modern_warm',
      brightness: 65,
      slideshowMinutes: 15,
      artworkTitle: 'Starry Night Gallery',
    },
    philipsAmbilight: {
      style: 'follow_video',
      colorHex: '#38BDF8',
      brightness: 80,
    },
    sonyDualAudio: {
      speakerVolume: 24,
      headphoneVolume: 40,
      pictureMute: false,
      ecoMode: 'off',
    },
    lgGameOptimizer: {
      gameOptimizer: false,
      eyeComfort: false,
      oledCarePixelShift: true,
    },
    vizioSmartCast: {
      paired: false,
      pinVerifiedAt: null,
      picturePreset: 'Calibrated Dark',
    },
    rokuPro: {
      lastFindRemoteAt: null,
      devScreenshotReady: true,
    },
  };

  public getState(): BrandProState {
    return JSON.parse(JSON.stringify(this.state)) as BrandProState;
  }

  public updateFeature(
    brand: string,
    feature: string,
    payload: Record<string, unknown>
  ): { ok: true; state: BrandProState; protocolPayload: Record<string, unknown>; message: string } | { ok: false; status: number; error: string } {
    const caps = getTvFeatureCapabilities(brand);

    if (feature === 'art_mode') {
      if (!caps.samsungArtMode) {
        return { ok: false, status: 400, error: 'Art Mode is only supported on Samsung Tizen TVs.' };
      }
      const mode = String(payload.mode || 'art_mode');
      if (mode === 'tv_mode' || mode === 'art_mode' || mode === 'ambient_mode') {
        this.state.samsungArtMode.mode = mode;
      }
      if (typeof payload.matte === 'string' && ['none', 'modern_warm', 'shadowbox_polar', 'flexible_neutral'].includes(payload.matte)) {
        this.state.samsungArtMode.matte = payload.matte as BrandProState['samsungArtMode']['matte'];
      }
      if (payload.brightness !== undefined && Number.isFinite(Number(payload.brightness))) {
        this.state.samsungArtMode.brightness = Math.max(0, Math.min(100, Math.round(Number(payload.brightness))));
      }
      if (typeof payload.artworkTitle === 'string' && payload.artworkTitle.trim()) {
        this.state.samsungArtMode.artworkTitle = payload.artworkTitle.trim().slice(0, 60);
      }
      return {
        ok: true,
        state: this.getState(),
        protocolPayload: {
          method: 'ms.channel.emit',
          params: {
            event: 'art_app_request',
            data: {
              request: 'set_artmode_status',
              value: this.state.samsungArtMode.mode === 'art_mode' ? 'on' : 'off',
              matte: this.state.samsungArtMode.matte,
              brightness: this.state.samsungArtMode.brightness,
            },
          },
        },
        message: `Samsung ${this.state.samsungArtMode.mode.replace('_', ' ')} updated (${this.state.samsungArtMode.brightness}% brightness).`,
      };
    }

    if (feature === 'ambilight') {
      if (!caps.philipsAmbilight) {
        return { ok: false, status: 400, error: 'Ambilight is only supported on Philips JointSPACE TVs.' };
      }
      const style = String(payload.style || this.state.philipsAmbilight.style);
      if (['follow_video', 'follow_audio', 'lounge_static', 'off'].includes(style)) {
        this.state.philipsAmbilight.style = style as BrandProState['philipsAmbilight']['style'];
      }
      if (typeof payload.colorHex === 'string' && HEX_COLOR_RE.test(payload.colorHex.trim())) {
        this.state.philipsAmbilight.colorHex = payload.colorHex.trim().toUpperCase();
      }
      if (payload.brightness !== undefined && Number.isFinite(Number(payload.brightness))) {
        this.state.philipsAmbilight.brightness = Math.max(0, Math.min(100, Math.round(Number(payload.brightness))));
      }
      return {
        ok: true,
        state: this.getState(),
        protocolPayload: {
          endpoint: '/6/ambilight/currentconfiguration',
          styleName: this.state.philipsAmbilight.style.toUpperCase(),
          color: this.state.philipsAmbilight.colorHex,
          brightness: this.state.philipsAmbilight.brightness,
        },
        message: `Philips Ambilight set to ${this.state.philipsAmbilight.style.replace('_', ' ')} (${this.state.philipsAmbilight.colorHex}).`,
      };
    }

    if (feature === 'sony_audio') {
      if (!caps.sonyDualAudio) {
        return { ok: false, status: 400, error: 'Dual Speaker/Headphone audio is only supported on Sony Bravia TVs.' };
      }
      if (payload.speakerVolume !== undefined && Number.isFinite(Number(payload.speakerVolume))) {
        this.state.sonyDualAudio.speakerVolume = Math.max(0, Math.min(100, Math.round(Number(payload.speakerVolume))));
      }
      if (payload.headphoneVolume !== undefined && Number.isFinite(Number(payload.headphoneVolume))) {
        this.state.sonyDualAudio.headphoneVolume = Math.max(0, Math.min(100, Math.round(Number(payload.headphoneVolume))));
      }
      if (payload.pictureMute !== undefined) {
        this.state.sonyDualAudio.pictureMute = Boolean(payload.pictureMute);
      }
      return {
        ok: true,
        state: this.getState(),
        protocolPayload: {
          endpoint: '/sony/audio',
          method: 'setAudioVolume',
          params: [
            { target: 'speaker', volume: String(this.state.sonyDualAudio.speakerVolume) },
            { target: 'headphone', volume: String(this.state.sonyDualAudio.headphoneVolume) },
          ],
          pictureMute: this.state.sonyDualAudio.pictureMute,
        },
        message: `Sony Bravia updated · Speaker ${this.state.sonyDualAudio.speakerVolume}% · Headphones ${this.state.sonyDualAudio.headphoneVolume}%.`,
      };
    }

    if (feature === 'lg_pro') {
      if (!caps.lgGameOptimizer) {
        return { ok: false, status: 400, error: 'Game Optimizer & OLED Care are only supported on LG webOS TVs.' };
      }
      if (payload.gameOptimizer !== undefined) this.state.lgGameOptimizer.gameOptimizer = Boolean(payload.gameOptimizer);
      if (payload.eyeComfort !== undefined) this.state.lgGameOptimizer.eyeComfort = Boolean(payload.eyeComfort);
      if (payload.oledCarePixelShift !== undefined) this.state.lgGameOptimizer.oledCarePixelShift = Boolean(payload.oledCarePixelShift);
      return {
        ok: true,
        state: this.getState(),
        protocolPayload: {
          uri: 'ssap://settings/setSystemSettings',
          category: 'picture',
          settings: {
            gameOptimizer: this.state.lgGameOptimizer.gameOptimizer ? 'on' : 'off',
            eyeComfortMode: this.state.lgGameOptimizer.eyeComfort ? 'on' : 'off',
            screenShift: this.state.lgGameOptimizer.oledCarePixelShift ? 'on' : 'off',
          },
        },
        message: 'LG webOS Pro settings synced.',
      };
    }

    if (feature === 'find_remote') {
      if (!caps.rokuFindRemote) {
        return { ok: false, status: 400, error: 'Find Remote chime is only supported on Roku / TCL TVs.' };
      }
      this.state.rokuPro.lastFindRemoteAt = Date.now();
      return {
        ok: true,
        state: this.getState(),
        protocolPayload: { method: 'POST', path: '/keypress/FindRemote' },
        message: 'Roku Find Remote chime triggered on port 8060.',
      };
    }

    if (feature === 'vizio_pair') {
      if (!caps.vizioPinPair) {
        return { ok: false, status: 400, error: 'SmartCast 4-digit PIN pairing is only for Vizio TVs.' };
      }
      if (typeof payload.pin === 'string') {
        const cleanPin = payload.pin.trim();
        if (!FOUR_DIGIT_PIN_RE.test(cleanPin)) {
          return { ok: false, status: 400, error: 'Enter the exact 4-digit PIN displayed on your Vizio TV.' };
        }
        this.state.vizioSmartCast.paired = true;
        this.state.vizioSmartCast.pinVerifiedAt = Date.now();
      }
      if (typeof payload.picturePreset === 'string' && ['Calibrated Dark', 'Vivid', 'Game', 'Standard'].includes(payload.picturePreset)) {
        this.state.vizioSmartCast.picturePreset = payload.picturePreset as BrandProState['vizioSmartCast']['picturePreset'];
      }
      return {
        ok: true,
        state: this.getState(),
        protocolPayload: {
          endpoint: '/pairing/pair',
          paired: this.state.vizioSmartCast.paired,
          picturePreset: this.state.vizioSmartCast.picturePreset,
        },
        message: this.state.vizioSmartCast.paired
          ? `Vizio SmartCast paired · Preset: ${this.state.vizioSmartCast.picturePreset}.`
          : `Vizio SmartCast preset set to ${this.state.vizioSmartCast.picturePreset}.`,
      };
    }

    return { ok: false, status: 400, error: 'Unknown brand pro feature.' };
  }
}
