import { createDefaultProtocolRegistry } from './protocols/index.ts';
import { TvProtocolCapabilities } from './protocols/types.ts';

const protocolRegistry = createDefaultProtocolRegistry();

export interface TvUiFeatureCapabilities extends TvProtocolCapabilities {
  /** LG webOS panel-off audio-only mode (ssap://com.webos.service.tvpower/power/turnOffScreen) */
  screenOff: boolean;
  /** Direct audio output routing (TV Speaker / HDMI ARC / Bluetooth / Optical) */
  soundOutput: boolean;
  /** Live on-screen pointer / cursor control (LG webOS Pointer Socket or Android ADB HID) */
  pointer: boolean;
  /** Touch swipe / pointer trackpad surface (available on all TVs with directional navigation) */
  trackpad: boolean;
  /** On-screen toast notification overlay (LG webOS createToast) */
  toastMessage: boolean;
  /** Direct HTTP 206 media casting via TV browser / URL intent */
  mediaCast: boolean;
  /** LG-specific hardware spec sheet and DTS Virtual:X / Clear Voice III controls */
  lgHardwareSpecs: boolean;
  /** Android TV / Google TV Remote Protocol v2 (ports 6467/6466 mTLS PIN — no ADB needed) */
  androidRemoteV2: boolean;
  /** Universal DLNA / UPnP AVTransport media casting */
  dlnaCast: boolean;
  /** Dynamic installed apps & live TV channel list */
  liveChannelGuide: boolean;
  /** Programmatic TV screen snapshot (LG bscpylgtv, Android screencap, Roku dev capture) */
  tvScreenshot: boolean;
  /** Samsung The Frame / Tizen Art Mode & Ambient Mode */
  samsungArtMode: boolean;
  /** Philips JointSPACE Ambilight control (Follow Video, Audio, Lounge RGB) */
  philipsAmbilight: boolean;
  /** Sony Bravia separate Speaker vs Headphone volume & Picture Mute */
  sonyDualAudio: boolean;
  /** Roku / TCL ECP Find Remote chime & dynamic channel icons */
  rokuFindRemote: boolean;
  /** Vizio SmartCast 4-digit PIN pairing & SmartCast presets */
  vizioPinPair: boolean;
  /** LG webOS Game Optimizer, Eye Comfort & OLED Care */
  lgGameOptimizer: boolean;
}

export type TvUiFeatureKey = keyof TvUiFeatureCapabilities;

export const ALL_TV_UI_FEATURE_KEYS: readonly TvUiFeatureKey[] = [
  'power',
  'volume',
  'absoluteVolume',
  'dpad',
  'textInput',
  'appLaunch',
  'youtubeDeepLink',
  'directPictureControl',
  'directSoundControl',
  'mediaPlayback',
  'urlLaunch',
  'screenOff',
  'soundOutput',
  'pointer',
  'trackpad',
  'toastMessage',
  'mediaCast',
  'lgHardwareSpecs',
  'androidRemoteV2',
  'dlnaCast',
  'liveChannelGuide',
  'tvScreenshot',
  'samsungArtMode',
  'philipsAmbilight',
  'sonyDualAudio',
  'rokuFindRemote',
  'vizioPinPair',
  'lgGameOptimizer',
] as const;

/**
 * Computes the exact set of UI features genuinely supported by a given TV brand
 * directly from its registered TvProtocolAdapter. Any feature returning `false`
 * must be hidden from the UI when that specific TV brand is active.
 */
export function getTvFeatureCapabilities(brand: string): TvUiFeatureCapabilities {
  const norm = String(brand || 'lg').trim().toLowerCase();
  const adapter = protocolRegistry.resolve(norm);
  const caps = adapter.capabilities;
  const isLg = adapter.id === 'lg-webos-ssap';
  const isSamsung = adapter.id === 'samsung-tizen-ws';
  const isSony = adapter.id === 'sony-bravia-ip';
  const isRoku = adapter.id === 'roku-ecp-http';
  const isAndroidFamily = adapter.id === 'android-adb-tcp';
  const isPhilips = adapter.id === 'philips-jointspace-rest';
  const isVizio = adapter.id === 'vizio-smartcast-rest';

  return {
    ...caps,
    screenOff: isLg,
    soundOutput: Boolean(caps.directSoundControl),
    pointer: isLg || isAndroidFamily,
    trackpad: Boolean(caps.dpad),
    toastMessage: isLg,
    mediaCast: Boolean(caps.urlLaunch),
    lgHardwareSpecs: isLg,
    androidRemoteV2: isAndroidFamily,
    dlnaCast: true,
    liveChannelGuide: true,
    tvScreenshot: isLg || isAndroidFamily || isRoku,
    samsungArtMode: isSamsung,
    philipsAmbilight: isPhilips,
    sonyDualAudio: isSony,
    rokuFindRemote: isRoku,
    vizioPinPair: isVizio,
    lgGameOptimizer: isLg,
  };
}

export function isFeatureSupportedForBrand(
  brand: string,
  feature: TvUiFeatureKey
): boolean {
  const caps = getTvFeatureCapabilities(brand);
  return Boolean(caps[feature]);
}

export function getSupportedFeaturesForBrand(brand: string): TvUiFeatureKey[] {
  const caps = getTvFeatureCapabilities(brand);
  return ALL_TV_UI_FEATURE_KEYS.filter((k) => Boolean(caps[k]));
}

export function getHiddenFeaturesForBrand(brand: string): TvUiFeatureKey[] {
  const caps = getTvFeatureCapabilities(brand);
  return ALL_TV_UI_FEATURE_KEYS.filter((k) => !caps[k]);
}
