export type AvCapabilityLevel = 'direct-api' | 'hybrid-api' | 'menu-trigger';

export type CalibrationSliderKey = 'backlight' | 'contrast' | 'brightness' | 'color' | 'sharpness';

export interface BrandAvProfile {
  brand: string;
  brandDisplay: string;
  pictureCapability: AvCapabilityLevel;
  soundCapability: AvCapabilityLevel;
  supportsDirectSliders: boolean;
  supportedSliders: CalibrationSliderKey[];
  supportsDirectSoundOutput: boolean;
  supportsScreenOff: boolean;
  pictureModes: string[];
  soundModes: string[];
  audioOutputs: { id: string; label: string }[];
  pictureSubLabel: string;
  soundSubLabel: string;
  drawerNote: string;
  tvMenuActionLabel: string;
}

export interface SonyAvHttpPayload {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: string;
}

export function normalizeAvBrand(brand: string | undefined | null): string {
  const raw = String(brand || '').toLowerCase().trim();
  if (!raw || raw.includes('lg') || raw.includes('webos')) return 'lg';
  if (raw.includes('samsung') || raw.includes('tizen')) return 'samsung';
  if (raw.includes('sony') || raw.includes('bravia')) return 'sony';
  if (raw.includes('vizio') || raw.includes('smartcast')) return 'vizio';
  if (raw.includes('philips') || raw.includes('jointspace') || raw.includes('ambilight')) return 'philips';
  if (raw.includes('tcl')) return 'tcl';
  if (raw.includes('roku')) return 'roku';
  if (raw.includes('fire')) return 'firetv';
  if (raw.includes('mi') || raw.includes('xiaomi')) return 'mitv';
  if (raw.includes('android') || raw.includes('google') || raw.includes('shield')) return 'androidtv';
  if (raw.includes('hisense') || raw.includes('vidaa')) return 'hisense';
  return raw;
}

export function resolveBrandAvProfile(brand: string | undefined | null): BrandAvProfile {
  const key = normalizeAvBrand(brand);

  switch (key) {
    case 'lg':
      return {
        brand: 'lg',
        brandDisplay: 'LG webOS',
        pictureCapability: 'direct-api',
        soundCapability: 'direct-api',
        supportsDirectSliders: true,
        supportedSliders: ['backlight', 'contrast', 'brightness', 'color', 'sharpness'],
        supportsDirectSoundOutput: true,
        supportsScreenOff: true,
        pictureModes: ['Vivid', 'Cinema', 'Standard', 'Sports', 'Game', 'Active HDR', 'Eco', 'ISF Dark'],
        soundModes: ['Standard', 'Cinema', 'Clear Voice III', 'Sports', 'Music', 'Game'],
        audioOutputs: [
          { id: 'tv_speaker', label: 'TV Speaker' },
          { id: 'external_arc', label: 'HDMI ARC' },
          { id: 'bt_soundbar', label: 'Bluetooth' },
          { id: 'external_optical', label: 'Optical' },
        ],
        pictureSubLabel: 'Direct SSAP',
        soundSubLabel: 'Direct SSAP',
        drawerNote: 'LG webOS applies Picture Modes, calibration sliders, Sound Modes, and Audio Output directly over LAN SSAP.',
        tvMenuActionLabel: 'Open LG Settings',
      };
    case 'vizio':
      return {
        brand: 'vizio',
        brandDisplay: 'Vizio SmartCast',
        pictureCapability: 'direct-api',
        soundCapability: 'direct-api',
        supportsDirectSliders: true,
        supportedSliders: ['backlight', 'contrast', 'brightness', 'color', 'sharpness'],
        supportsDirectSoundOutput: true,
        supportsScreenOff: false,
        pictureModes: ['Vivid', 'Standard', 'Calibrated', 'Calibrated Dark', 'Game', 'Bright'],
        soundModes: ['Auto', 'Movie', 'Music', 'Direct', 'Night'],
        audioOutputs: [
          { id: 'tv_speaker', label: 'TV Speakers On' },
          { id: 'external_arc', label: 'Soundbar / ARC' },
        ],
        pictureSubLabel: 'SmartCast API',
        soundSubLabel: 'SmartCast EQ',
        drawerNote: 'Vizio SmartCast directly updates picture_mode, calibration sliders, audio EQ, and speaker routing over HTTPS :7345.',
        tvMenuActionLabel: 'Open Vizio Menu',
      };
    case 'sony':
      return {
        brand: 'sony',
        brandDisplay: 'Sony Bravia',
        pictureCapability: 'hybrid-api',
        soundCapability: 'direct-api',
        supportsDirectSliders: false,
        supportedSliders: [],
        supportsDirectSoundOutput: true,
        supportsScreenOff: false,
        pictureModes: ['Standard', 'Cinema', 'Vivid', 'Game', 'Sports'],
        soundModes: ['Standard', 'Cinema', 'Music', 'Sports', 'Dialogue'],
        audioOutputs: [
          { id: 'tv_speaker', label: 'TV Speaker' },
          { id: 'external_arc', label: 'Audio System / eARC' },
        ],
        pictureSubLabel: 'Sony IRCC Cycle',
        soundSubLabel: 'Sony Audio API',
        drawerNote: 'Sony Bravia directly switches Sound Mode & Audio Output via /sony/audio and cycles Picture Mode via IRCC.',
        tvMenuActionLabel: 'Cycle Bravia Picture',
      };
    case 'samsung':
      return {
        brand: 'samsung',
        brandDisplay: 'Samsung Tizen',
        pictureCapability: 'menu-trigger',
        soundCapability: 'menu-trigger',
        supportsDirectSliders: false,
        supportedSliders: [],
        supportsDirectSoundOutput: false,
        supportsScreenOff: false,
        pictureModes: ['Dynamic', 'Standard', 'Natural', 'Movie', 'Filmmaker'],
        soundModes: ['Standard', 'Adaptive Sound', 'Amplify'],
        audioOutputs: [],
        pictureSubLabel: 'Samsung P.Mode',
        soundSubLabel: 'Samsung S.Mode',
        drawerNote: 'Samsung Tizen cycles Picture Mode (KEY_PMODE), Sound Mode (KEY_SMODE), and opens Tools for Audio Output over LAN WS.',
        tvMenuActionLabel: 'Open Samsung Tools',
      };
    case 'androidtv':
    case 'firetv':
    case 'mitv': {
      const display = key === 'firetv' ? 'Fire TV' : key === 'mitv' ? 'Mi TV' : 'Android TV';
      return {
        brand: key,
        brandDisplay: display,
        pictureCapability: 'hybrid-api',
        soundCapability: 'menu-trigger',
        supportsDirectSliders: true,
        supportedSliders: ['backlight'],
        supportsDirectSoundOutput: false,
        supportsScreenOff: false,
        pictureModes: ['Display Settings'],
        soundModes: ['Sound Settings'],
        audioOutputs: [],
        pictureSubLabel: 'ADB Display',
        soundSubLabel: 'ADB Sound',
        drawerNote: `${display} adjusts screen brightness directly via ADB and launches native Display & Sound settings on TV.`,
        tvMenuActionLabel: `Open ${display} Display / Sound`,
      };
    }
    case 'philips':
      return {
        brand: 'philips',
        brandDisplay: 'Philips',
        pictureCapability: 'menu-trigger',
        soundCapability: 'menu-trigger',
        supportsDirectSliders: false,
        supportedSliders: [],
        supportsDirectSoundOutput: false,
        supportsScreenOff: false,
        pictureModes: ['Vivid', 'Natural', 'Standard', 'Movie', 'Game', 'ISF Night'],
        soundModes: ['Original', 'Movie', 'Music', 'Game', 'Dialogue'],
        audioOutputs: [],
        pictureSubLabel: 'PictureStyle Key',
        soundSubLabel: 'SoundStyle Key',
        drawerNote: 'Philips JointSPACE triggers native PictureStyle and SoundStyle pickers directly over HTTP :1925.',
        tvMenuActionLabel: 'Open Philips Style',
      };
    case 'roku':
    case 'tcl': {
      const display = key === 'tcl' ? 'TCL Roku' : 'Roku';
      return {
        brand: key,
        brandDisplay: display,
        pictureCapability: 'menu-trigger',
        soundCapability: 'menu-trigger',
        supportsDirectSliders: false,
        supportedSliders: [],
        supportsDirectSoundOutput: false,
        supportsScreenOff: false,
        pictureModes: ['Roku * Overlay'],
        soundModes: ['Roku * Overlay'],
        audioOutputs: [],
        pictureSubLabel: 'Roku * Menu',
        soundSubLabel: 'Roku * Menu',
        drawerNote: `${display} opens the live Star (*) Picture & Sound overlay menu so you can adjust modes during playback.`,
        tvMenuActionLabel: 'Open * Picture & Sound',
      };
    }
    case 'hisense':
      return {
        brand: 'hisense',
        brandDisplay: 'Hisense VIDAA',
        pictureCapability: 'menu-trigger',
        soundCapability: 'menu-trigger',
        supportsDirectSliders: false,
        supportedSliders: [],
        supportsDirectSoundOutput: false,
        supportsScreenOff: false,
        pictureModes: ['Vivid', 'Standard', 'Theater Day', 'Theater Night', 'Sports', 'Game'],
        soundModes: ['Standard', 'Theater', 'Music', 'Speech', 'Late Night'],
        audioOutputs: [],
        pictureSubLabel: 'VIDAA Picture',
        soundSubLabel: 'VIDAA Sound',
        drawerNote: 'Hisense VIDAA triggers native KEY_PICTURE and KEY_SOUND overlays over LAN MQTT.',
        tvMenuActionLabel: 'Open VIDAA Settings',
      };
    default:
      return {
        brand: key,
        brandDisplay: brand ? String(brand).toUpperCase() : 'Universal TV',
        pictureCapability: 'menu-trigger',
        soundCapability: 'menu-trigger',
        supportsDirectSliders: false,
        supportedSliders: [],
        supportsDirectSoundOutput: false,
        supportsScreenOff: false,
        pictureModes: ['Standard'],
        soundModes: ['Standard'],
        audioOutputs: [],
        pictureSubLabel: 'TV Picture Menu',
        soundSubLabel: 'TV Sound Menu',
        drawerNote: 'Sends universal TV Picture & Sound menu triggers over your local network.',
        tvMenuActionLabel: 'Open TV Settings',
      };
  }
}

export function mapSoundOutputForSony(output: string): string {
  const clean = String(output || '').toLowerCase();
  if (clean.includes('arc') || clean.includes('optical') || clean.includes('bt') || clean.includes('soundbar')) {
    return 'audioSystem';
  }
  return 'speaker';
}

export function buildSonyAvRequest(
  ip: string,
  psk: string,
  payload: { action?: string; output?: string; mode?: string; key?: string; value?: unknown }
): SonyAvHttpPayload | null {
  const cleanPsk = (psk || '0000').trim();
  const action = String(payload.action || '');

  if (action === 'sound_output') {
    const targetValue = mapSoundOutputForSony(String(payload.output || 'tv_speaker'));
    return {
      url: `http://${ip}/sony/audio`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-PSK': cleanPsk,
      },
      body: JSON.stringify({
        method: 'setSoundSettings',
        params: [{ settings: [{ target: 'outputTerminal', value: targetValue }] }],
        id: 1,
        version: '1.1',
      }),
    };
  }

  if (action === 'sound_mode') {
    const modeVal = String(payload.mode || 'standard').toLowerCase();
    return {
      url: `http://${ip}/sony/audio`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-PSK': cleanPsk,
      },
      body: JSON.stringify({
        method: 'setSoundSettings',
        params: [{ settings: [{ target: 'soundMode', value: modeVal }] }],
        id: 1,
        version: '1.1',
      }),
    };
  }

  if (action === 'picture_mode' || action === 'picture_setting') {
    // Sony IRCC PictureMode (AAAAAQAAAAEAAABkAw==) / Options (AAAAAgAAAJcAAAA2Aw==)
    const irccCode = action === 'picture_mode' ? 'AAAAAQAAAAEAAABkAw==' : 'AAAAAgAAAJcAAAA2Aw==';
    const soapBody = `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:X_SendIRCC xmlns:u="urn:schemas-sony-com:service:IRCC:1">
      <IRCCCode>${irccCode}</IRCCCode>
    </u:X_SendIRCC>
  </s:Body>
</s:Envelope>`;
    return {
      url: `http://${ip}/sony/IRCC`,
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=UTF-8',
        SOAPACTION: '"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC"',
        'X-Auth-PSK': cleanPsk,
      },
      body: soapBody,
    };
  }

  return null;
}

export function buildAdbAvCommand(payload: {
  action?: string;
  key?: string;
  value?: unknown;
  settings?: Record<string, number>;
}): string | null {
  const action = String(payload.action || '');
  if (action === 'picture_setting') {
    const key = String(payload.key || '').toLowerCase();
    const rawVal =
      payload.settings && (typeof payload.settings.backlight === 'number' || typeof payload.settings.brightness === 'number')
        ? Number(payload.settings.backlight ?? payload.settings.brightness)
        : Number(payload.value);
    if ((key === 'backlight' || key === 'brightness' || payload.settings) && Number.isFinite(rawVal)) {
      const clampedPct = Math.max(0, Math.min(100, Math.round(rawVal)));
      const androidLevel = Math.max(10, Math.min(255, Math.round((clampedPct / 100) * 255)));
      return `settings put system screen_brightness ${androidLevel}`;
    }
    return 'am start -a android.settings.DISPLAY_SETTINGS';
  }
  if (action === 'picture_mode') {
    return 'am start -a android.settings.DISPLAY_SETTINGS';
  }
  if (action === 'sound_mode' || action === 'sound_output') {
    return 'am start -a android.settings.SOUND_SETTINGS';
  }
  return null;
}

export function buildSamsungAvKey(payload: { action?: string }): string | null {
  const action = String(payload.action || '');
  if (action === 'picture_mode') return 'KEY_PMODE';
  if (action === 'sound_mode') return 'KEY_SMODE';
  if (action === 'sound_output' || action === 'picture_setting') return 'KEY_TOOLS';
  return null;
}

export function buildHisenseAvKey(payload: { action?: string }): string | null {
  const action = String(payload.action || '');
  if (action === 'picture_mode' || action === 'picture_setting') return 'KEY_PICTURE';
  if (action === 'sound_mode' || action === 'sound_output') return 'KEY_SOUND';
  return null;
}

export function buildRokuAvPath(payload: { action?: string }): string | null {
  const action = String(payload.action || '');
  if (
    action === 'picture_mode' ||
    action === 'picture_setting' ||
    action === 'sound_mode' ||
    action === 'sound_output'
  ) {
    return '/keypress/Info';
  }
  return null;
}
