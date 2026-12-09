export type VoiceIntent =
  | { type: 'action'; action: Record<string, unknown>; summary: string }
  | { type: 'brand_pro'; feature: 'art_mode' | 'ambilight' | 'find_remote'; payload: Record<string, unknown>; summary: string }
  | { type: 'multi_room'; groupAction: 'power_off_all' | 'mute_all' | 'wake_all'; summary: string }
  | { type: 'unknown'; transcript: string; summary: string };

const APP_ALIASES: Array<{ keywords: string[]; id: string; label: string }> = [
  { keywords: ['youtube', 'you tube'], id: 'youtube.leanback.v4', label: 'YouTube' },
  { keywords: ['netflix'], id: 'netflix', label: 'Netflix' },
  { keywords: ['prime video', 'amazon prime', 'prime'], id: 'amazon', label: 'Prime Video' },
  { keywords: ['disney', 'hotstar', 'jiohotstar'], id: 'com.disney.disneyplus-prod', label: 'Hotstar / Disney+' },
  { keywords: ['spotify', 'music'], id: 'com.webos.app.music', label: 'Music' },
  { keywords: ['browser', 'web browser', 'internet'], id: 'com.webos.app.browser', label: 'Web Browser' },
  { keywords: ['live tv', 'cable', 'antenna'], id: 'com.webos.app.livetv', label: 'Live TV' },
];

/**
 * Deterministic, local-only voice command parser (no external API keys or eval).
 * Maps spoken phrases into allowlisted TV remote, brand-pro, or multi-room intents.
 */
export function parseVoiceCommand(rawTranscript: string): VoiceIntent {
  const cleaned = String(rawTranscript || '')
    .trim()
    .replace(/\s+/g, ' ');
  const lower = cleaned.toLowerCase();

  if (!lower) {
    return { type: 'unknown', transcript: '', summary: 'Speak a TV command like "Open Netflix" or "Volume 35".' };
  }

  // 1. Multi-Room group commands
  if (/(turn off|power off|shut down)\s+(all|every)\s+tv/.test(lower) || lower === 'all tvs off') {
    return { type: 'multi_room', groupAction: 'power_off_all', summary: 'Powering off all registered TVs.' };
  }
  if (/mute\s+(all|every)\s+tv/.test(lower) || lower === 'mute all') {
    return { type: 'multi_room', groupAction: 'mute_all', summary: 'Muting all registered TVs.' };
  }
  if (/(wake|turn on|power on)\s+(all|every)\s+tv/.test(lower)) {
    return { type: 'multi_room', groupAction: 'wake_all', summary: 'Sending Smart Wake to all TVs.' };
  }

  // 2. YouTube search / play query
  const ytMatch = cleaned.match(/^(?:search\s+youtube\s+(?:for\s+)?|youtube\s+search\s+|play\s+(.+?)\s+on\s+youtube|play\s+youtube\s+)(.+)?$/i);
  if (ytMatch) {
    const query = (ytMatch[1] || ytMatch[2] || '').trim();
    if (query) {
      return {
        type: 'action',
        action: { action: 'youtube_launch', query },
        summary: `Searching YouTube on TV for "${query}".`,
      };
    }
  }

  // 3. Volume exact number ("volume 35", "set volume to 40")
  const volNum = lower.match(/(?:set\s+)?vol(?:ume)?\s+(?:to\s+)?(\d{1,3})/);
  if (volNum) {
    const val = Math.max(0, Math.min(100, Number(volNum[1])));
    return {
      type: 'action',
      action: { action: 'vol_set', value: val },
      summary: `Setting TV volume to ${val}%.`,
    };
  }
  if (/(vol(?:ume)?\s*up|louder|turn\s+it\s+up|increase\s+vol)/.test(lower)) {
    return { type: 'action', action: { action: 'vol_up' }, summary: 'Volume Up.' };
  }
  if (/(vol(?:ume)?\s*down|quieter|softer|turn\s+it\s+down|lower\s+vol|decrease\s+vol)/.test(lower)) {
    return { type: 'action', action: { action: 'vol_down' }, summary: 'Volume Down.' };
  }
  if (/\bunmute\b/.test(lower)) {
    return { type: 'action', action: { action: 'mute', value: false }, summary: 'Unmuting TV.' };
  }
  if (/\bmute\b/.test(lower)) {
    return { type: 'action', action: { action: 'mute', value: true }, summary: 'Muting TV.' };
  }

  // 4. Inputs (HDMI 1/2/3, AV)
  const hdmiMatch = lower.match(/\bhdmi\s*([1-4])\b/);
  if (hdmiMatch) {
    const num = hdmiMatch[1];
    return {
      type: 'action',
      action: { action: 'input', id: `HDMI_${num}` },
      summary: `Switching TV input to HDMI ${num}.`,
    };
  }

  // 5. Brand-exclusive pro controls (Art Mode, Ambilight, Find Remote)
  if (/\bart\s*mode\b/.test(lower)) {
    const turnOff = /\boff\b/.test(lower);
    return {
      type: 'brand_pro',
      feature: 'art_mode',
      payload: { mode: turnOff ? 'tv_mode' : 'art_mode' },
      summary: turnOff ? 'Exiting Samsung Art Mode.' : 'Activating Samsung Art Mode.',
    };
  }
  if (/\bambilight\b/.test(lower)) {
    const style = /\boff\b/.test(lower)
      ? 'off'
      : /\baudio\b|\bmusic\b/.test(lower)
        ? 'follow_audio'
        : /\blounge\b|\bcolor\b/.test(lower)
          ? 'lounge_static'
          : 'follow_video';
    return {
      type: 'brand_pro',
      feature: 'ambilight',
      payload: { style },
      summary: `Setting Philips Ambilight to ${style.replace('_', ' ')}.`,
    };
  }
  if (/\bfind\s+(?:my\s+)?remote\b/.test(lower)) {
    return {
      type: 'brand_pro',
      feature: 'find_remote',
      payload: {},
      summary: 'Triggering Roku Find Remote chime.',
    };
  }

  // 6. Power & Screen Off
  if (/\bscreen\s+off\b|\baudio\s+only\b/.test(lower)) {
    return { type: 'action', action: { action: 'screen_off' }, summary: 'Turning TV panel off (Audio-Only mode).' };
  }
  if (/(turn\s+off|power\s+off|sleep\s+tv|shut\s+down)/.test(lower)) {
    return { type: 'action', action: { action: 'power_off' }, summary: 'Powering off TV.' };
  }
  if (/(turn\s+on|power\s+on|wake\s+tv|wake\s+up)/.test(lower)) {
    return { type: 'action', action: { action: 'power_on' }, summary: 'Waking TV.' };
  }

  // 7. Media playback & navigation
  if (/\bpause\b/.test(lower)) {
    return { type: 'action', action: { action: 'pause' }, summary: 'Pausing playback.' };
  }
  if (/\bplay\b|\bresume\b/.test(lower) && !lower.includes('youtube')) {
    return { type: 'action', action: { action: 'play' }, summary: 'Resuming playback.' };
  }
  if (/\bgo\s+home\b|\bhome\s+screen\b|^home$/.test(lower)) {
    return { type: 'action', action: { action: 'key', key: 'HOME' }, summary: 'Going to TV Home screen.' };
  }
  if (/\bgo\s+back\b|^back$/.test(lower)) {
    return { type: 'action', action: { action: 'key', key: 'BACK' }, summary: 'Navigating Back.' };
  }

  // 8. App launching ("open netflix", "launch youtube")
  if (/(open|launch|start|switch\s+to)\s+/.test(lower)) {
    for (const app of APP_ALIASES) {
      if (app.keywords.some((kw) => lower.includes(kw))) {
        return {
          type: 'action',
          action: { action: 'app', id: app.id },
          summary: `Opening ${app.label} on TV.`,
        };
      }
    }
  }

  return {
    type: 'unknown',
    transcript: cleaned,
    summary: `Didn't recognize "${cleaned}". Try "Open YouTube", "Volume 30", "HDMI 2", or "Power off all TVs".`,
  };
}
