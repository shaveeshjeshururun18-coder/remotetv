export type MacroStepType =
  | 'power_on'
  | 'power_off'
  | 'input'
  | 'app'
  | 'volume'
  | 'backlight'
  | 'sound_output'
  | 'mute'
  | 'delay'
  | 'ir_code'
  | 'webhook'
  | 'message';

export interface MacroStep {
  id: string;
  type: MacroStepType;
  value: string;
  label?: string;
}

export interface ActivityMacro {
  id: string;
  name: string;
  icon: 'movie' | 'game' | 'news' | 'moon' | 'music' | 'custom';
  description: string;
  targetScope: 'active' | 'all' | `room:${string}`;
  steps: MacroStep[];
  builtIn?: boolean;
}

export interface FamilyProfile {
  id: string;
  name: string;
  role: 'admin' | 'kids' | 'guest';
  maxVolume: number;
  allowedAppIds: string[] | null; // null = all apps allowed
  pinnedAppIds: string[];
  pinHash: string | null;
  description: string;
}

export interface ButtonMapping {
  slotId: string;
  slotLabel: string;
  group: 'color' | 'macro' | 'gesture';
  targetType: 'none' | 'command' | 'app' | 'activity' | 'webhook' | 'ir';
  targetValue: string;
  targetLabel: string;
}

export interface WebhookTrigger {
  id: string;
  name: string;
  url: string;
  method: 'POST' | 'GET';
  bodyJson: string;
  description?: string;
}

export interface RoomGroup {
  id: string;
  name: string;
  tvIps: string[];
}

export interface EcosystemDeviceProfile {
  id: string;
  name: string;
  type: 'soundbar' | 'avr' | 'appletv' | 'chromecast' | 'firetv' | 'xbox' | 'playstation' | 'ir_box';
  brand: string;
  controlMethod: 'ir' | 'hdmi_cec' | 'bluetooth' | 'wifi';
  hdmiInput?: string;
  roomId?: string;
  notes?: string;
}

export interface RoutineSchedule {
  id: string;
  name: string;
  timeHHMM: string; // 24-hour "22:30"
  actionType: 'activity' | 'sleep_all' | 'dim_screen';
  actionTarget: string;
  enabled: boolean;
  lastTriggeredDate?: string;
}

export interface UniversalSearchResult {
  id: string;
  category: 'search' | 'activity' | 'profile' | 'room' | 'webhook' | 'ir' | 'app' | 'command';
  title: string;
  subtitle: string;
  badge: string;
  payload: Record<string, string>;
}

export const DEFAULT_ACTIVITIES: ActivityMacro[] = [
  {
    id: 'act_movie_night',
    name: 'Movie Night',
    icon: 'movie',
    description: 'Switch to HDMI ARC, lower backlight, set cinema sound & comfy volume.',
    targetScope: 'active',
    builtIn: true,
    steps: [
      { id: 's1', type: 'input', value: 'HDMI_2', label: 'Switch to HDMI 2 (ARC)' },
      { id: 's2', type: 'sound_output', value: 'external_arc', label: 'Route audio to Soundbar / ARC' },
      { id: 's3', type: 'backlight', value: '40', label: 'Dim backlight to 40%' },
      { id: 's4', type: 'volume', value: '28', label: 'Set volume to 28%' },
      { id: 's5', type: 'message', value: 'Movie Night ready', label: 'Show confirmation on TV' },
    ],
  },
  {
    id: 'act_gaming',
    name: 'Gaming Mode',
    icon: 'game',
    description: 'Jump to console HDMI 3, crisp bright screen, balanced game volume.',
    targetScope: 'active',
    builtIn: true,
    steps: [
      { id: 's1', type: 'input', value: 'HDMI_3', label: 'Switch to HDMI 3 (Console / PC)' },
      { id: 's2', type: 'backlight', value: '90', label: 'Set backlight to 90%' },
      { id: 's3', type: 'volume', value: '24', label: 'Set volume to 24%' },
      { id: 's4', type: 'message', value: 'Gaming Mode active', label: 'Show confirmation on TV' },
    ],
  },
  {
    id: 'act_morning_news',
    name: 'Morning News',
    icon: 'news',
    description: 'Open Live TV with bright daylight picture and clear morning volume.',
    targetScope: 'active',
    builtIn: true,
    steps: [
      { id: 's1', type: 'app', value: 'com.webos.app.livetv', label: 'Open Live TV' },
      { id: 's2', type: 'backlight', value: '82', label: 'Set backlight to 82%' },
      { id: 's3', type: 'volume', value: '18', label: 'Set volume to 18%' },
    ],
  },
  {
    id: 'act_goodnight',
    name: 'Goodnight All',
    icon: 'moon',
    description: 'Mute TV, dim screen briefly, and power off every TV in your home.',
    targetScope: 'all',
    builtIn: true,
    steps: [
      { id: 's1', type: 'volume', value: '10', label: 'Lower volume to 10%' },
      { id: 's2', type: 'delay', value: '600', label: 'Wait 0.6s' },
      { id: 's3', type: 'power_off', value: 'all', label: 'Power off all room TVs' },
    ],
  },
];

export const DEFAULT_FAMILY_PROFILES: FamilyProfile[] = [
  {
    id: 'prof_parents',
    name: 'Parents',
    role: 'admin',
    maxVolume: 100,
    allowedAppIds: null,
    pinnedAppIds: [],
    pinHash: null,
    description: 'Full remote access, all apps, no volume cap.',
  },
  {
    id: 'prof_kids',
    name: 'Kids',
    role: 'kids',
    maxVolume: 35,
    allowedAppIds: [
      'youtube',
      'netflix',
      'disney',
      'hotstar',
      'prime',
      'livetv',
      'plex',
    ],
    pinnedAppIds: [],
    pinHash: null,
    description: 'Safe 35% volume cap and family-friendly app filter.',
  },
  {
    id: 'prof_guest',
    name: 'Guest',
    role: 'guest',
    maxVolume: 50,
    allowedAppIds: ['netflix', 'youtube', 'prime', 'livetv', 'spotify', 'hdmi'],
    pinnedAppIds: [],
    pinHash: null,
    description: 'Simple guest mode capped at 50% volume.',
  },
];

export const DEFAULT_BUTTON_MAPPINGS: ButtonMapping[] = [
  {
    slotId: 'color_red',
    slotLabel: 'Red Key',
    group: 'color',
    targetType: 'activity',
    targetValue: 'act_movie_night',
    targetLabel: 'Movie Night',
  },
  {
    slotId: 'color_green',
    slotLabel: 'Green Key',
    group: 'color',
    targetType: 'activity',
    targetValue: 'act_gaming',
    targetLabel: 'Gaming Mode',
  },
  {
    slotId: 'color_yellow',
    slotLabel: 'Yellow Key',
    group: 'color',
    targetType: 'command',
    targetValue: 'toggle_screen_off',
    targetLabel: 'Screen Off (Audio)',
  },
  {
    slotId: 'color_blue',
    slotLabel: 'Blue Key',
    group: 'color',
    targetType: 'activity',
    targetValue: 'act_goodnight',
    targetLabel: 'Goodnight All',
  },
  {
    slotId: 'macro_m1',
    slotLabel: 'Macro M1',
    group: 'macro',
    targetType: 'activity',
    targetValue: 'act_movie_night',
    targetLabel: 'Movie Night',
  },
  {
    slotId: 'macro_m2',
    slotLabel: 'Macro M2',
    group: 'macro',
    targetType: 'activity',
    targetValue: 'act_morning_news',
    targetLabel: 'Morning News',
  },
  {
    slotId: 'macro_m3',
    slotLabel: 'Macro M3',
    group: 'macro',
    targetType: 'command',
    targetValue: 'mute_toggle',
    targetLabel: 'Mute / Unmute',
  },
  {
    slotId: 'gesture_ok_hold',
    slotLabel: 'Long-Press OK',
    group: 'gesture',
    targetType: 'command',
    targetValue: 'back',
    targetLabel: 'Back',
  },
];

export const DEFAULT_ROOMS: RoomGroup[] = [
  { id: 'room_living', name: 'Living Room', tvIps: [] },
  { id: 'room_bedroom', name: 'Bedroom', tvIps: [] },
  { id: 'room_kids', name: 'Kids Room', tvIps: [] },
];

export const DEFAULT_ECOSYSTEM_DEVICES: EcosystemDeviceProfile[] = [
  {
    id: 'eco_soundbar',
    name: 'Living Room Soundbar',
    type: 'soundbar',
    brand: 'soundbar',
    controlMethod: 'ir',
    hdmiInput: 'HDMI_2',
    roomId: 'room_living',
    notes: 'Fallback NEC IR power, mute & volume routing.',
  },
  {
    id: 'eco_console',
    name: 'Game Console',
    type: 'xbox',
    brand: 'hdmi_cec',
    controlMethod: 'hdmi_cec',
    hdmiInput: 'HDMI_3',
    roomId: 'room_living',
    notes: 'Switches TV input via HDMI-CEC.',
  },
];

export function clampVolumeForProfile(requestedVol: number, profile: FamilyProfile | null | undefined): {
  volume: number;
  wasCapped: boolean;
  cap: number;
} {
  const safeReq = Number.isFinite(requestedVol) ? Math.max(0, Math.min(100, Math.round(requestedVol))) : 0;
  const cap = profile && Number.isFinite(profile.maxVolume)
    ? Math.max(5, Math.min(100, Math.round(profile.maxVolume)))
    : 100;
  if (safeReq > cap) {
    return { volume: cap, wasCapped: true, cap };
  }
  return { volume: safeReq, wasCapped: false, cap };
}

export function isAppAllowedForProfile(
  app: { id?: string; title?: string },
  profile: FamilyProfile | null | undefined
): boolean {
  if (!profile || profile.allowedAppIds === null) return true;
  if (!Array.isArray(profile.allowedAppIds) || profile.allowedAppIds.length === 0) return false;
  const haystack = `${app.id || ''} ${app.title || ''}`.toLowerCase();
  return profile.allowedAppIds.some((rule) => {
    const clean = String(rule || '').trim().toLowerCase();
    return Boolean(clean) && haystack.includes(clean);
  });
}

export function hashProfilePin(pin: string): string {
  const clean = String(pin || '').trim();
  if (!clean) return '';
  let h = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `pin_${(h >>> 0).toString(16)}`;
}

export function verifyProfilePin(pin: string, expectedHash: string | null | undefined): boolean {
  if (!expectedHash) return true;
  return hashProfilePin(pin) === expectedHash;
}

export function describeMacroStep(step: MacroStep): string {
  if (step.label && step.label.trim()) return step.label.trim();
  switch (step.type) {
    case 'power_on': return step.value === 'all' ? 'Power on all TVs' : 'Power on TV';
    case 'power_off': return step.value === 'all' ? 'Power off all TVs' : 'Power off TV';
    case 'input': return `Switch input to ${step.value.replace('_', ' ')}`;
    case 'app': return `Launch app ${step.value}`;
    case 'volume': return `Set volume to ${step.value}%`;
    case 'backlight': return `Set backlight to ${step.value}%`;
    case 'sound_output': return `Sound output: ${step.value.replace('_', ' ')}`;
    case 'mute': return step.value === 'off' ? 'Unmute TV' : 'Mute TV';
    case 'delay': return `Wait ${Math.max(100, Number(step.value) || 500)} ms`;
    case 'ir_code': return `Send IR: ${step.value}`;
    case 'webhook': return `Trigger webhook: ${step.value}`;
    case 'message': return `TV message: "${step.value}"`;
    default: return step.value || step.type;
  }
}

export function isValidWebhookUrl(rawUrl: string): { ok: boolean; normalized: string; reason?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: false, normalized: '', reason: 'Enter a webhook URL.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, normalized: '', reason: 'Invalid URL format. Include http:// or https://.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, normalized: '', reason: 'Only http:// and https:// webhooks are supported.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host === 'metadata.internal') {
    return { ok: false, normalized: '', reason: 'Cloud metadata addresses are blocked for safety.' };
  }
  return { ok: true, normalized: parsed.toString() };
}

export function shouldTriggerSchedule(
  schedule: RoutineSchedule,
  now: Date
): boolean {
  if (!schedule.enabled) return false;
  if (!/^\d{2}:\d{2}$/.test(schedule.timeHHMM)) return false;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const currentHHMM = `${hh}:${mm}`;
  if (currentHHMM !== schedule.timeHHMM) return false;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return schedule.lastTriggeredDate !== today;
}

export function formatScheduleDateKey(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function buildUniversalSearchSuggestions(
  query: string,
  options: {
    activities?: ActivityMacro[];
    profiles?: FamilyProfile[];
    rooms?: RoomGroup[];
    webhooks?: WebhookTrigger[];
  } = {}
): UniversalSearchResult[] {
  const q = String(query || '').trim();
  const qLow = q.toLowerCase();
  const results: UniversalSearchResult[] = [];

  if (q.length >= 2) {
    const isUrl = /^https?:\/\//i.test(q);
    if (!isUrl) {
      results.push(
        {
          id: 'uni_yt',
          category: 'search',
          title: `Search YouTube for "${q}"`,
          subtitle: 'Open YouTube on TV and type query automatically',
          badge: 'YouTube',
          payload: { provider: 'youtube', query: q },
        },
        {
          id: 'uni_nf',
          category: 'search',
          title: `Search Netflix for "${q}"`,
          subtitle: 'Launch Netflix on TV and send title search',
          badge: 'Netflix',
          payload: { provider: 'netflix', query: q },
        },
        {
          id: 'uni_pv',
          category: 'search',
          title: `Search Prime Video for "${q}"`,
          subtitle: 'Launch Prime Video and search title on TV',
          badge: 'Prime',
          payload: { provider: 'prime', query: q },
        },
        {
          id: 'uni_sp',
          category: 'search',
          title: `Search Spotify for "${q}"`,
          subtitle: 'Launch Spotify on TV and type song or artist',
          badge: 'Spotify',
          payload: { provider: 'spotify', query: q },
        }
      );
    }
  }

  const activities = options.activities || [];
  for (const act of activities) {
    if (!qLow || `${act.name} ${act.description} activity macro`.toLowerCase().includes(qLow)) {
      results.push({
        id: `act_${act.id}`,
        category: 'activity',
        title: `Run: ${act.name}`,
        subtitle: `${act.steps.length} steps · ${act.description}`,
        badge: 'Activity',
        payload: { activityId: act.id },
      });
    }
  }

  const profiles = options.profiles || [];
  for (const prof of profiles) {
    if (!qLow || `${prof.name} ${prof.role} profile kids guest parent`.toLowerCase().includes(qLow)) {
      results.push({
        id: `prof_${prof.id}`,
        category: 'profile',
        title: `Profile: ${prof.name}`,
        subtitle: `Max volume ${prof.maxVolume}% · ${prof.allowedAppIds === null ? 'All apps' : 'Filtered apps'}`,
        badge: 'Profile',
        payload: { profileId: prof.id },
      });
    }
  }

  const rooms = options.rooms || [];
  for (const room of rooms) {
    if (!qLow || `${room.name} room group`.toLowerCase().includes(qLow)) {
      results.push({
        id: `room_${room.id}`,
        category: 'room',
        title: `Room: ${room.name}`,
        subtitle: `${room.tvIps.length} assigned TV${room.tvIps.length === 1 ? '' : 's'} · Open Multi-Room`,
        badge: 'Room',
        payload: { roomId: room.id },
      });
    }
  }

  const webhooks = options.webhooks || [];
  for (const wh of webhooks) {
    if (!qLow || `${wh.name} ${wh.description || ''} webhook home assistant`.toLowerCase().includes(qLow)) {
      results.push({
        id: `wh_${wh.id}`,
        category: 'webhook',
        title: `Webhook: ${wh.name}`,
        subtitle: `${wh.method} ${wh.url}`,
        badge: 'Webhook',
        payload: { webhookId: wh.id },
      });
    }
  }

  return results;
}

export function sanitizeProntoHexHint(brand: string, protocol: string, hexCode: string): string {
  const b = String(brand || 'lg').toUpperCase();
  const p = String(protocol || 'nec').toUpperCase();
  return `${b} · ${p} · ${hexCode}`;
}
