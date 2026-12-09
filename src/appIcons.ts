export interface AppVisualMeta {
  id: string;
  label: string;
  accentBg: string;
  accentBorder: string;
  accentColor: string;
  svgInner: string;
}

const APP_VISUALS: Record<string, Omit<AppVisualMeta, 'id' | 'label'>> = {
  youtube: {
    accentBg: 'rgba(239, 68, 68, 0.14)',
    accentBorder: 'rgba(239, 68, 68, 0.34)',
    accentColor: '#f87171',
    svgInner:
      '<rect x="2.5" y="5.5" width="19" height="13" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.9"/><polygon points="10,9.2 15.8,12 10,14.8" fill="currentColor" stroke="none"/>',
  },
  netflix: {
    accentBg: 'rgba(229, 9, 20, 0.15)',
    accentBorder: 'rgba(229, 9, 20, 0.36)',
    accentColor: '#fb7185',
    svgInner:
      '<path d="M7 19V5l10 14V5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  prime: {
    accentBg: 'rgba(14, 165, 233, 0.14)',
    accentBorder: 'rgba(14, 165, 233, 0.34)',
    accentColor: '#38bdf8',
    svgInner:
      '<polygon points="9.5,6.5 16.5,10.5 9.5,14.5" fill="currentColor" stroke="none"/><path d="M5 17.5c4.5 2.4 9.5 2.4 14 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  hotstar: {
    accentBg: 'rgba(59, 130, 246, 0.15)',
    accentBorder: 'rgba(59, 130, 246, 0.35)',
    accentColor: '#60a5fa',
    svgInner:
      '<path d="M12 3.5l2.3 5.2 5.7.5-4.3 3.7 1.3 5.6L12 15.5l-5 3 1.3-5.6-4.3-3.7 5.7-.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  },
  jiocinema: {
    accentBg: 'rgba(236, 72, 153, 0.14)',
    accentBorder: 'rgba(236, 72, 153, 0.34)',
    accentColor: '#f472b6',
    svgInner:
      '<rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 5v14M17 5v14M3 9.5h4M17 9.5h4M3 14.5h4M17 14.5h4" stroke="currentColor" stroke-width="1.6"/>',
  },
  sonyliv: {
    accentBg: 'rgba(245, 158, 11, 0.14)',
    accentBorder: 'rgba(245, 158, 11, 0.34)',
    accentColor: '#fbbf24',
    svgInner:
      '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><polygon points="10.2,8.8 15.6,12 10.2,15.2" fill="currentColor" stroke="none"/>',
  },
  livetv: {
    accentBg: 'rgba(16, 185, 129, 0.14)',
    accentBorder: 'rgba(16, 185, 129, 0.34)',
    accentColor: '#34d399',
    svgInner:
      '<rect x="3" y="7" width="18" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M8.5 3.5L12 7l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  music: {
    accentBg: 'rgba(168, 85, 247, 0.15)',
    accentBorder: 'rgba(168, 85, 247, 0.35)',
    accentColor: '#c084fc',
    svgInner:
      '<path d="M9 18V6l11-2v12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="17.5" cy="16" r="2.5" fill="none" stroke="currentColor" stroke-width="1.9"/>',
  },
  photos: {
    accentBg: 'rgba(20, 184, 166, 0.14)',
    accentBorder: 'rgba(20, 184, 166, 0.34)',
    accentColor: '#2dd4bf',
    svgInner:
      '<rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8.5" cy="10" r="1.5" fill="currentColor"/><path d="M4 17l5.2-5 3.8 3.6 2.8-2.6L20 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  browser: {
    accentBg: 'rgba(99, 102, 241, 0.15)',
    accentBorder: 'rgba(99, 102, 241, 0.35)',
    accentColor: '#818cf8',
    svgInner:
      '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="4" ry="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 9h17M3.5 15h17" stroke="currentColor" stroke-width="1.6"/>',
  },
};

const DEFAULT_VISUAL: Omit<AppVisualMeta, 'id' | 'label'> = {
  accentBg: 'rgba(148, 163, 184, 0.14)',
  accentBorder: 'rgba(148, 163, 184, 0.3)',
  accentColor: '#cbd5e1',
  svgInner:
    '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/>',
};

export function normalizeAppKey(input: string): string {
  const s = String(input || '').toLowerCase();
  if (s.includes('youtube')) return 'youtube';
  if (s.includes('netflix')) return 'netflix';
  if (s.includes('prime') || s.includes('amazon')) return 'prime';
  if (s.includes('hotstar') || s.includes('disney')) return 'hotstar';
  if (s.includes('jio')) return 'jiocinema';
  if (s.includes('sony')) return 'sonyliv';
  if (s.includes('live') || s.includes('tv')) return 'livetv';
  if (s.includes('music') || s.includes('spotify')) return 'music';
  if (s.includes('photo') || s.includes('media') || s.includes('video')) return 'photos';
  if (s.includes('browser') || s.includes('web')) return 'browser';
  return 'generic';
}

export function getAppVisualMeta(appIdOrName: string, displayLabel?: string): AppVisualMeta {
  const key = normalizeAppKey(appIdOrName || displayLabel || '');
  const visual = APP_VISUALS[key] || DEFAULT_VISUAL;
  return {
    id: key,
    label: displayLabel || appIdOrName || 'App',
    ...visual,
  };
}
