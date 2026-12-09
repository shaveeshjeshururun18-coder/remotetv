export type AudioSourceKind = 'app' | 'input';

export interface SourceAudioProfile {
  key: string;
  kind: AudioSourceKind;
  label: string;
  volume: number;
  soundMode: string;
  updatedAt: number;
}

export interface AudioMemoryState {
  version: number;
  autoRecall: boolean;
  autoLearn: boolean;
  safeCapEnabled: boolean;
  safeCapMax: number;
  profiles: Record<string, SourceAudioProfile>;
}

export interface SafeVolumeResult {
  volume: number;
  wasCapped: boolean;
  capMax: number | null;
}

export interface AudioRecallResult {
  shouldApply: boolean;
  volume: number;
  soundMode: string | null;
  wasCapped: boolean;
  label: string;
  profile: SourceAudioProfile | null;
}

export type HouseholdAudioPresetId = 'balanced' | 'night' | 'kids' | 'cinema';

export const AUDIO_MEMORY_STORAGE_KEY = 'ssj_app_audio_memory_v1';
export const MIN_SAFE_CAP = 10;
export const MAX_SAFE_CAP = 100;

export const SOUND_MODE_OPTIONS = [
  'Standard',
  'Cinema',
  'Clear Voice III',
  'Cricket',
  'Music',
  'Game',
] as const;

export function clampVolume(val: number): number {
  if (!Number.isFinite(val)) return 20;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function clampSafeCap(val: number): number {
  if (!Number.isFinite(val)) return 45;
  return Math.max(MIN_SAFE_CAP, Math.min(MAX_SAFE_CAP, Math.round(val)));
}

export function normalizeSourceKey(kind: AudioSourceKind, rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');

  if (!cleaned) return `${kind}:default`;

  // Normalize common aliases across apps & inputs so profiles stay consistent
  if (kind === 'app') {
    if (cleaned.includes('youtube')) return 'app:youtube';
    if (cleaned.includes('netflix') || cleaned === 'com.leanback.v4') return 'app:netflix';
    if (cleaned.includes('amazon') || cleaned.includes('prime')) return 'app:prime_video';
    if (cleaned.includes('hotstar')) return 'app:hotstar';
    if (cleaned.includes('jiocinema') || cleaned.includes('jio')) return 'app:jiocinema';
    if (cleaned.includes('sonyliv')) return 'app:sonyliv';
    if (cleaned.includes('livetv') || cleaned === 'live_tv') return 'app:livetv';
    if (cleaned.includes('music')) return 'app:music';
    if (cleaned.includes('browser')) return 'app:browser';
    if (cleaned.includes('photo')) return 'app:photo_video';
  }

  if (kind === 'input') {
    if (cleaned.includes('hdmi_1') || cleaned === 'hdmi1') return 'input:hdmi_1';
    if (cleaned.includes('hdmi_2') || cleaned === 'hdmi2') return 'input:hdmi_2';
    if (cleaned.includes('hdmi_3') || cleaned === 'hdmi3') return 'input:hdmi_3';
    if (cleaned.includes('av')) return 'input:av_1';
    if (cleaned.includes('live')) return 'app:livetv';
  }

  return `${kind}:${cleaned}`;
}

export function createDefaultAudioMemoryState(now = Date.now()): AudioMemoryState {
  const mk = (
    key: string,
    kind: AudioSourceKind,
    label: string,
    volume: number,
    soundMode: string,
  ): SourceAudioProfile => ({
    key,
    kind,
    label,
    volume: clampVolume(volume),
    soundMode,
    updatedAt: now,
  });

  return {
    version: 1,
    autoRecall: true,
    autoLearn: true,
    safeCapEnabled: false,
    safeCapMax: 45,
    profiles: {
      'app:livetv': mk('app:livetv', 'app', 'Live TV', 26, 'Clear Voice III'),
      'app:youtube': mk('app:youtube', 'app', 'YouTube', 24, 'Clear Voice III'),
      'app:netflix': mk('app:netflix', 'app', 'Netflix', 44, 'Cinema'),
      'app:prime_video': mk('app:prime_video', 'app', 'Prime Video', 42, 'Cinema'),
      'app:hotstar': mk('app:hotstar', 'app', 'Hotstar', 34, 'Cricket'),
      'app:music': mk('app:music', 'app', 'Music', 36, 'Music'),
      'input:hdmi_1': mk('input:hdmi_1', 'input', 'HDMI 1 (STB)', 30, 'Standard'),
      'input:hdmi_2': mk('input:hdmi_2', 'input', 'HDMI 2 (ARC)', 40, 'Cinema'),
      'input:hdmi_3': mk('input:hdmi_3', 'input', 'HDMI 3 (PC)', 32, 'Game'),
    },
  };
}

export function applySafeVolumeCap(
  targetVol: number,
  options: Pick<AudioMemoryState, 'safeCapEnabled' | 'safeCapMax'>,
): SafeVolumeResult {
  const clamped = clampVolume(targetVol);
  if (!options.safeCapEnabled) {
    return { volume: clamped, wasCapped: false, capMax: null };
  }
  const cap = clampSafeCap(options.safeCapMax);
  if (clamped > cap) {
    return { volume: cap, wasCapped: true, capMax: cap };
  }
  return { volume: clamped, wasCapped: false, capMax: cap };
}

export function resolveSourceAudioRecall(
  state: AudioMemoryState,
  sourceKey: string,
): AudioRecallResult {
  const profile = state.profiles[sourceKey] || null;
  if (!state.autoRecall || !profile) {
    return {
      shouldApply: false,
      volume: 0,
      soundMode: null,
      wasCapped: false,
      label: profile ? profile.label : sourceKey,
      profile,
    };
  }

  const capped = applySafeVolumeCap(profile.volume, state);
  return {
    shouldApply: true,
    volume: capped.volume,
    soundMode: profile.soundMode || null,
    wasCapped: capped.wasCapped,
    label: profile.label,
    profile,
  };
}

export function recordLearnedAudioSetting(
  state: AudioMemoryState,
  sourceKey: string,
  update: {
    kind?: AudioSourceKind;
    label?: string;
    volume?: number;
    soundMode?: string;
    force?: boolean;
    now?: number;
  },
): AudioMemoryState {
  if (!state.autoLearn && !update.force) return state;
  const existing = state.profiles[sourceKey];
  const inferredKind: AudioSourceKind =
    update.kind || existing?.kind || (sourceKey.startsWith('input:') ? 'input' : 'app');
  const nextProfile: SourceAudioProfile = {
    key: sourceKey,
    kind: inferredKind,
    label: update.label || existing?.label || sourceKey.replace(/^(app|input):/, ''),
    volume: update.volume !== undefined ? clampVolume(update.volume) : existing?.volume ?? 25,
    soundMode: update.soundMode || existing?.soundMode || 'Standard',
    updatedAt: update.now ?? Date.now(),
  };

  return {
    ...state,
    profiles: {
      ...state.profiles,
      [sourceKey]: nextProfile,
    },
  };
}

export function applyHouseholdAudioPreset(
  state: AudioMemoryState,
  presetId: HouseholdAudioPresetId,
  now = Date.now(),
): AudioMemoryState {
  if (presetId === 'night') {
    return {
      ...state,
      autoRecall: true,
      safeCapEnabled: true,
      safeCapMax: 28,
    };
  }
  if (presetId === 'kids') {
    return {
      ...state,
      autoRecall: true,
      safeCapEnabled: true,
      safeCapMax: 35,
    };
  }
  if (presetId === 'cinema') {
    const nextProfiles = { ...state.profiles };
    if (nextProfiles['app:netflix']) {
      nextProfiles['app:netflix'] = {
        ...nextProfiles['app:netflix'],
        volume: 52,
        soundMode: 'Cinema',
        updatedAt: now,
      };
    }
    if (nextProfiles['app:prime_video']) {
      nextProfiles['app:prime_video'] = {
        ...nextProfiles['app:prime_video'],
        volume: 50,
        soundMode: 'Cinema',
        updatedAt: now,
      };
    }
    return {
      ...state,
      autoRecall: true,
      safeCapEnabled: false,
      profiles: nextProfiles,
    };
  }
  return createDefaultAudioMemoryState(now);
}

export function serializeAudioMemoryState(state: AudioMemoryState): string {
  return JSON.stringify(state);
}

export function parseAudioMemoryState(raw: string | null | undefined, now = Date.now()): AudioMemoryState {
  const defaults = createDefaultAudioMemoryState(now);
  if (!raw || typeof raw !== 'string') return defaults;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;

    const mergedProfiles: Record<string, SourceAudioProfile> = { ...defaults.profiles };
    if (parsed.profiles && typeof parsed.profiles === 'object') {
      for (const [k, item] of Object.entries(parsed.profiles)) {
        if (!item || typeof item !== 'object') continue;
        const p = item as Partial<SourceAudioProfile>;
        const safeKey = String(p.key || k).trim();
        if (!safeKey) continue;
        mergedProfiles[safeKey] = {
          key: safeKey,
          kind: p.kind === 'input' ? 'input' : 'app',
          label: String(p.label || mergedProfiles[safeKey]?.label || safeKey),
          volume: clampVolume(Number(p.volume)),
          soundMode: typeof p.soundMode === 'string' && p.soundMode.trim() ? p.soundMode.trim() : 'Standard',
          updatedAt: Number.isFinite(Number(p.updatedAt)) ? Number(p.updatedAt) : now,
        };
      }
    }

    return {
      version: 1,
      autoRecall: typeof parsed.autoRecall === 'boolean' ? parsed.autoRecall : defaults.autoRecall,
      autoLearn: typeof parsed.autoLearn === 'boolean' ? parsed.autoLearn : defaults.autoLearn,
      safeCapEnabled: typeof parsed.safeCapEnabled === 'boolean' ? parsed.safeCapEnabled : defaults.safeCapEnabled,
      safeCapMax: clampSafeCap(Number(parsed.safeCapMax ?? defaults.safeCapMax)),
      profiles: mergedProfiles,
    };
  } catch {
    return defaults;
  }
}
