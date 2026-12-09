/**
 * First-Time Onboarding ("Get Started") Pure State Machine & Brand Pairing Profiles
 * Inspired by LG ThinQ, Samsung SmartThings, Google TV, and Windows OOBE.
 */

export type OnboardingStepId = 'welcome' | 'connect' | 'pair' | 'ready';

export const ONBOARDING_STEPS: readonly OnboardingStepId[] = [
  'welcome',
  'connect',
  'pair',
  'ready',
] as const;

export type OnboardingPairingMethod = 'pin' | 'allow' | 'psk' | 'instant';

export interface BrandOnboardingProfile {
  id: string;
  label: string;
  subtitle: string;
  protocol: string;
  defaultPort: number;
  pairingMethod: OnboardingPairingMethod;
  codeLength: number;
  codePlaceholder: string;
  pairHeadline: string;
  pairInstructions: string;
  actionLabel: string;
}

export interface OnboardingDeviceChoice {
  ip: string;
  brand: string;
  name: string;
  model?: string;
  paired?: boolean;
  signalPercent?: number;
}

export interface OnboardingPreferences {
  theme: 'dark' | 'light';
  mode: 'simple' | 'pro';
}

export interface OnboardingState {
  stepIndex: number;
  stepId: OnboardingStepId;
  selectedBrand: string;
  selectedDevice: OnboardingDeviceChoice | null;
  manualIp: string;
  pairingCode: string;
  paired: boolean;
  preferences: OnboardingPreferences;
  completed: boolean;
  skipped: boolean;
}

export const ONBOARDING_STORAGE_KEY = 'ssj_onboarding_completed_v1';

const BRAND_PROFILES: Record<string, BrandOnboardingProfile> = {
  lg: {
    id: 'lg',
    label: 'LG webOS',
    subtitle: 'OLED · NanoCell · UHD',
    protocol: 'webOS SSAP',
    defaultPort: 3000,
    pairingMethod: 'allow',
    codeLength: 0,
    codePlaceholder: '',
    pairHeadline: 'Accept the connection on your LG TV',
    pairInstructions:
      'A prompt appears in the top-right corner of your LG TV screen. Select Yes / Allow with your TV remote or tap Pair & Continue below.',
    actionLabel: 'Pair LG TV',
  },
  samsung: {
    id: 'samsung',
    label: 'Samsung',
    subtitle: 'QLED · Crystal UHD · Tizen',
    protocol: 'Tizen WS TLS',
    defaultPort: 8002,
    pairingMethod: 'allow',
    codeLength: 0,
    codePlaceholder: '',
    pairHeadline: 'Allow remote access on your Samsung TV',
    pairInstructions:
      'Look at the top of your Samsung TV screen and choose Allow to trust this device permanently.',
    actionLabel: 'Authorize Samsung TV',
  },
  sony: {
    id: 'sony',
    label: 'Sony BRAVIA',
    subtitle: 'XR OLED · Google TV · IRCC',
    protocol: 'BRAVIA JSON-RPC',
    defaultPort: 80,
    pairingMethod: 'psk',
    codeLength: 4,
    codePlaceholder: 'e.g. 0000 or Pre-Shared Key',
    pairHeadline: 'Enter your Sony BRAVIA PIN or PSK',
    pairInstructions:
      'Enter the 4-digit PIN displayed on your TV or the Pre-Shared Key set under Network → Home Network → IP Control.',
    actionLabel: 'Verify Sony Key',
  },
  roku: {
    id: 'roku',
    label: 'Roku TV',
    subtitle: 'Roku Ultra · TCL · Streaming Stick',
    protocol: 'Roku ECP',
    defaultPort: 8060,
    pairingMethod: 'instant',
    codeLength: 0,
    codePlaceholder: '',
    pairHeadline: 'Instant Wi-Fi connection ready',
    pairInstructions:
      'Roku connects directly over your local Wi-Fi without needing a PIN code. Tap Connect Now to start controlling.',
    actionLabel: 'Connect Roku Instantly',
  },
  android_tv: {
    id: 'android_tv',
    label: 'Google / Android TV',
    subtitle: 'Chromecast · Nvidia Shield · Mi TV',
    protocol: 'Android Remote v2',
    defaultPort: 6466,
    pairingMethod: 'pin',
    codeLength: 6,
    codePlaceholder: '6-character TV code',
    pairHeadline: 'Enter the pairing code on your TV',
    pairInstructions:
      'A 6-character pairing code appears on your Google TV or Android TV screen. Enter it below to link securely.',
    actionLabel: 'Verify Pairing Code',
  },
  fire_tv: {
    id: 'fire_tv',
    label: 'Fire TV',
    subtitle: 'Fire TV Stick · Cube · Omni',
    protocol: 'ADB Network Bridge',
    defaultPort: 5555,
    pairingMethod: 'allow',
    codeLength: 0,
    codePlaceholder: '',
    pairHeadline: 'Approve connection on your Fire TV',
    pairInstructions:
      'Ensure ADB Debugging is enabled in Fire TV Settings → My Fire TV → Developer Options, then tap Allow on your TV screen.',
    actionLabel: 'Authorize Fire TV',
  },
  hisense: {
    id: 'hisense',
    label: 'Hisense VIDAA',
    subtitle: 'ULED · Laser TV · VIDAA OS',
    protocol: 'VIDAA RemoteNow',
    defaultPort: 36669,
    pairingMethod: 'pin',
    codeLength: 4,
    codePlaceholder: '4-digit TV PIN',
    pairHeadline: 'Enter the 4-digit VIDAA PIN',
    pairInstructions:
      'Check your Hisense TV screen for the 4-digit RemoteNow pairing PIN and type it below.',
    actionLabel: 'Verify VIDAA PIN',
  },
};

export function listOnboardingBrands(): BrandOnboardingProfile[] {
  return Object.values(BRAND_PROFILES);
}

export function getBrandOnboardingProfile(
  brand?: string | null,
  fallbackName?: string | null
): BrandOnboardingProfile {
  const candidates = [String(brand || ''), String(fallbackName || '')]
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);

  for (const raw of candidates) {
    if (BRAND_PROFILES[raw]) return BRAND_PROFILES[raw];
    if (raw.includes('fire') || raw.includes('amazon')) return BRAND_PROFILES.fire_tv;
    if (raw.includes('roku')) return BRAND_PROFILES.roku;
    if (raw.includes('sony') || raw.includes('bravia')) return BRAND_PROFILES.sony;
    if (raw.includes('samsung') || raw.includes('tizen')) return BRAND_PROFILES.samsung;
    if (raw.includes('hisense') || raw.includes('vidaa')) return BRAND_PROFILES.hisense;
    if (
      raw.includes('android') ||
      raw.includes('google') ||
      raw.includes('chromecast') ||
      raw.includes('shield') ||
      raw.includes('mitv') ||
      raw.includes('mi_tv') ||
      raw.includes('mi tv') ||
      raw.includes('xiaomi') ||
      raw.includes('patchwall') ||
      raw.includes('tcl')
    ) {
      return BRAND_PROFILES.android_tv;
    }
    if (raw.includes('lg') || raw.includes('webos')) return BRAND_PROFILES.lg;
  }

  return BRAND_PROFILES.lg;
}

export function shouldShowFirstTimeOnboarding(input: {
  completedFlag?: string | null;
  searchQuery?: string | null;
}): boolean {
  const query = String(input.searchQuery || '');
  if (query) {
    const clean = query.startsWith('?') ? query.slice(1) : query;
    const params = new URLSearchParams(clean);
    if (params.get('autostart') === '1' || params.get('skipOnboarding') === '1') {
      return false;
    }
    if (params.get('onboarding') === '1') {
      return true;
    }
  }
  const flag = String(input.completedFlag || '').trim().toLowerCase();
  if (flag === '1' || flag === 'true' || flag === 'done') {
    return false;
  }
  return true;
}

export function validateOnboardingManualIp(ip: string): { ok: boolean; normalized: string; error?: string } {
  const trimmed = String(ip || '').trim();
  if (!trimmed) {
    return { ok: false, normalized: '', error: 'Enter your TV IP address (for example, 192.168.1.24).' };
  }
  const parts = trimmed.split('.');
  if (parts.length !== 4) {
    return { ok: false, normalized: trimmed, error: 'Use a valid IPv4 address like 192.168.1.24.' };
  }
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return { ok: false, normalized: trimmed, error: 'Each part of the IP address must be a number from 0 to 255.' };
    }
    const n = Number(part);
    if (n < 0 || n > 255) {
      return { ok: false, normalized: trimmed, error: 'IP address numbers must stay between 0 and 255.' };
    }
  }
  return { ok: true, normalized: trimmed };
}

export function validatePairingCode(brand: string, code: string): { ok: boolean; normalized: string; error?: string } {
  const profile = getBrandOnboardingProfile(brand);
  const trimmed = String(code || '').trim();
  if (profile.pairingMethod === 'instant' || profile.pairingMethod === 'allow') {
    return { ok: true, normalized: trimmed };
  }
  if (!trimmed) {
    return {
      ok: false,
      normalized: '',
      error: `Enter the ${profile.pairingMethod === 'psk' ? 'PIN or Pre-Shared Key' : `${profile.codeLength}-character code`} shown on your ${profile.label} TV.`,
    };
  }
  if (profile.pairingMethod === 'pin' && trimmed.length < 4) {
    return {
      ok: false,
      normalized: trimmed,
      error: `Code looks too short — check your ${profile.label} TV screen and enter the full PIN.`,
    };
  }
  return { ok: true, normalized: trimmed };
}

export const ONBOARDING_SAVED_TV_KEY = 'ssj_last_connected_tv_v1';

export const ONBOARDING_ROOMS: readonly string[] = [
  'Living Room',
  'Bedroom',
  'Media Room',
  'Office',
] as const;

export interface BrandTroubleshootingGuide {
  brandId: string;
  tvSettingPath: string;
  tips: string[];
}

const BRAND_TROUBLESHOOTING: Record<string, BrandTroubleshootingGuide> = {
  lg: {
    brandId: 'lg',
    tvSettingPath: 'TV Settings → General → External Devices → LG Connect Apps (ON)',
    tips: [
      'Confirm your phone/laptop and LG TV are on the same home Wi-Fi (avoid Guest Wi-Fi or VPN).',
      'Enable "LG Connect Apps" and "Turn on via Wi-Fi" in your LG webOS TV settings.',
      'If your router splits 2.4 GHz and 5 GHz with AP isolation, connect both devices to the same band.',
    ],
  },
  samsung: {
    brandId: 'samsung',
    tvSettingPath: 'TV Settings → General → External Device Manager → Device Connect Manager (Access Notification: First Time Only)',
    tips: [
      'Keep both your Samsung TV and this device on the same local Wi-Fi network without VPN.',
      'Enable "IP Remote" under Network → Expert Settings on your Samsung TV.',
      'If you previously hit Deny on the TV prompt, reset Allowed Devices in Device Connect Manager.',
    ],
  },
  sony: {
    brandId: 'sony',
    tvSettingPath: 'TV Settings → Network → Home Network → IP Control → Authentication (Pre-Shared Key)',
    tips: [
      'Turn on "Simple IP Control" or set Authentication to "Normal and Pre-Shared Key" on your Sony BRAVIA.',
      'Set a short Pre-Shared Key (for example 0000) and enter the exact same key during pairing.',
      'Ensure your BRAVIA TV and phone are on the same subnet (no Guest Wi-Fi or VPN).',
    ],
  },
  roku: {
    brandId: 'roku',
    tvSettingPath: 'Roku Settings → System → Advanced System Settings → Control by Mobile Apps (Enabled)',
    tips: [
      'Set "Control by Mobile Apps" to Default or Permissive in Roku Advanced System Settings.',
      'Ensure your Roku TV or Stick is awake and connected to the same Wi-Fi network (VPN off).',
      'Find the exact IP under Roku Settings → Network → About and paste it in Manual IP below.',
    ],
  },
  android_tv: {
    brandId: 'android_tv',
    tvSettingPath: 'TV Settings → Remotes & Accessories (or System → Cast) — Android TV Remote Service active',
    tips: [
      'Verify your Google TV / Android TV / Xiaomi Mi TV is on the same Wi-Fi network (disable VPN).',
      'Keep the TV awake on the Home screen so the 6-character pairing overlay can appear.',
      'Check the TV IP in Settings → Network & Internet → your Wi-Fi name → IP address.',
    ],
  },
  fire_tv: {
    brandId: 'fire_tv',
    tvSettingPath: 'Fire TV Settings → My Fire TV → Developer Options → ADB Debugging (ON)',
    tips: [
      'Turn on "ADB Debugging" in Fire TV Developer Options so local network control can connect.',
      'If Developer Options is hidden, click "About → Fire TV" 7 times with your Fire remote.',
      'Confirm your Fire TV and this device share the same Wi-Fi network with VPN turned off.',
    ],
  },
  hisense: {
    brandId: 'hisense',
    tvSettingPath: 'TV Settings → System → Application Settings → RemoteNow / Mobile App Control (ON)',
    tips: [
      'Turn on Mobile App / RemoteNow control and Wake on Wireless Network in Hisense VIDAA settings.',
      'Ensure both devices are on the exact same Wi-Fi network (avoid Guest networks or VPNs).',
      'Look up your TV IP in Settings → Network → Network Configuration and use Manual IP if needed.',
    ],
  },
};

export function getBrandTroubleshootingChecklist(
  brand?: string | null,
  fallbackName?: string | null
): BrandTroubleshootingGuide {
  const profile = getBrandOnboardingProfile(brand, fallbackName);
  return BRAND_TROUBLESHOOTING[profile.id] || BRAND_TROUBLESHOOTING.lg;
}

export interface SavedTvConnectionRecord {
  ip: string;
  brand: string;
  name: string;
  room: string;
  paired: boolean;
  savedAt: string;
}

export function formatSavedTvConnection(
  device: OnboardingDeviceChoice,
  room?: string | null,
  nowIso?: string
): SavedTvConnectionRecord {
  const profile = getBrandOnboardingProfile(device.brand, device.name);
  const cleanRoom = String(room || 'Living Room').trim() || 'Living Room';
  return {
    ip: String(device.ip || '').trim(),
    brand: profile.id,
    name: String(device.name || `${profile.label} TV`).trim(),
    room: cleanRoom,
    paired: Boolean(device.paired),
    savedAt: nowIso || new Date().toISOString(),
  };
}

export function parseSavedTvConnection(raw?: string | null): SavedTvConnectionRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const ipCheck = validateOnboardingManualIp(String(parsed.ip || ''));
    if (!ipCheck.ok) return null;
    const profile = getBrandOnboardingProfile(String(parsed.brand || ''), String(parsed.name || ''));
    return {
      ip: ipCheck.normalized,
      brand: profile.id,
      name: String(parsed.name || `${profile.label} TV`).trim(),
      room: String(parsed.room || 'Living Room').trim() || 'Living Room',
      paired: Boolean(parsed.paired),
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
    };
  } catch {
    return null;
  }
}

export type OnboardingRemoteTestAction = 'vol_up' | 'vol_down' | 'mute' | 'home';

export function createOnboardingStateMachine(initial?: Partial<OnboardingPreferences>) {
  const state: OnboardingState & {
    room: string;
    testedActions: OnboardingRemoteTestAction[];
    testConfirmed: boolean;
  } = {
    stepIndex: 0,
    stepId: ONBOARDING_STEPS[0],
    selectedBrand: 'lg',
    selectedDevice: null,
    manualIp: '',
    pairingCode: '',
    paired: false,
    room: 'Living Room',
    testedActions: [],
    testConfirmed: false,
    preferences: {
      theme: initial?.theme === 'light' ? 'light' : 'dark',
      mode: initial?.mode === 'pro' ? 'pro' : 'simple',
    },
    completed: false,
    skipped: false,
  };

  const syncStepId = () => {
    state.stepId = ONBOARDING_STEPS[state.stepIndex];
  };

  return {
    getState() {
      return {
        ...state,
        selectedDevice: state.selectedDevice ? { ...state.selectedDevice } : null,
        preferences: { ...state.preferences },
        testedActions: [...state.testedActions],
      };
    },
    goTo(stepId: OnboardingStepId) {
      const idx = ONBOARDING_STEPS.indexOf(stepId);
      if (idx >= 0) {
        state.stepIndex = idx;
        syncStepId();
      }
      return this.getState();
    },
    next() {
      if (state.stepIndex < ONBOARDING_STEPS.length - 1) {
        state.stepIndex += 1;
        syncStepId();
      }
      return this.getState();
    },
    prev() {
      if (state.stepIndex > 0) {
        state.stepIndex -= 1;
        syncStepId();
      }
      return this.getState();
    },
    selectBrand(brand: string) {
      state.selectedBrand = getBrandOnboardingProfile(brand).id;
      return this.getState();
    },
    selectDevice(device: OnboardingDeviceChoice) {
      state.selectedDevice = { ...device };
      state.selectedBrand = getBrandOnboardingProfile(device.brand, device.name).id;
      state.manualIp = device.ip;
      state.paired = Boolean(device.paired);
      return this.getState();
    },
    setManualIp(ip: string) {
      state.manualIp = String(ip || '').trim();
      return this.getState();
    },
    setPairingCode(code: string) {
      state.pairingCode = String(code || '').trim();
      return this.getState();
    },
    markPaired() {
      state.paired = true;
      if (state.selectedDevice) {
        state.selectedDevice.paired = true;
      }
      return this.getState();
    },
    setRoom(room: string) {
      const clean = String(room || '').trim();
      if (clean) state.room = clean;
      return this.getState();
    },
    recordRemoteTest(action: OnboardingRemoteTestAction) {
      if (!state.testedActions.includes(action)) {
        state.testedActions.push(action);
      }
      state.testConfirmed = true;
      return this.getState();
    },
    setPreferences(prefs: Partial<OnboardingPreferences>) {
      if (prefs.theme === 'dark' || prefs.theme === 'light') {
        state.preferences.theme = prefs.theme;
      }
      if (prefs.mode === 'simple' || prefs.mode === 'pro') {
        state.preferences.mode = prefs.mode;
      }
      return this.getState();
    },
    skip() {
      state.skipped = true;
      state.completed = true;
      return this.getState();
    },
    complete() {
      state.completed = true;
      state.skipped = false;
      return this.getState();
    },
    reset() {
      state.stepIndex = 0;
      state.stepId = ONBOARDING_STEPS[0];
      state.pairingCode = '';
      state.testedActions = [];
      state.testConfirmed = false;
      state.completed = false;
      state.skipped = false;
      return this.getState();
    },
  };
}
