export interface SimpleTvApp {
  id: string;
  title?: string;
}

export interface ShortcutContext {
  isTypingInInput: boolean;
  isModalOpen: boolean;
  isLaptopKeyboardLive: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export type ShortcutCommand =
  | { type: 'dpad'; dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' }
  | { type: 'ok' }
  | { type: 'play_pause' }
  | { type: 'volume_step'; delta: number }
  | { type: 'mute' }
  | { type: 'power' }
  | { type: 'home' }
  | { type: 'back' }
  | { type: 'exit' }
  | { type: 'ch_up' }
  | { type: 'ch_down' }
  | { type: 'app_slot'; index: number }
  | { type: 'radial' }
  | { type: 'quick_settings' }
  | { type: 'multi_view' }
  | { type: 'screen_off' }
  | { type: 'toggle_mini' }
  | { type: 'toggle_shortcuts_help' }
  | { type: 'type_char'; char: string }
  | { type: 'delete_char' }
  | { type: 'exit_live_keyboard' }
  | null;

export const DEFAULT_MAX_PINNED_APPS = 6;

/**
 * Returns a deduplicated list of apps ordered with pinned favorites first,
 * followed by recently launched apps, then the remaining installed apps.
 */
export function sortAndLimitPinnedApps<T extends SimpleTvApp>(
  apps: T[],
  favoriteIds: string[],
  recentIds: string[] = [],
  maxCount = 8,
): T[] {
  if (!Array.isArray(apps) || apps.length === 0) return [];
  const favSet = new Set(favoriteIds);
  const recentOrder = new Map<string, number>();
  recentIds.forEach((id, idx) => {
    if (!recentOrder.has(id)) recentOrder.set(id, idx);
  });

  const ordered = [...apps].sort((a, b) => {
    const aFav = favSet.has(a.id) ? 0 : 1;
    const bFav = favSet.has(b.id) ? 0 : 1;
    if (aFav !== bFav) return aFav - bFav;
    if (aFav === 0 && bFav === 0) {
      return favoriteIds.indexOf(a.id) - favoriteIds.indexOf(b.id);
    }
    const aRec = recentOrder.has(a.id) ? recentOrder.get(a.id)! : 9999;
    const bRec = recentOrder.has(b.id) ? recentOrder.get(b.id)! : 9999;
    if (aRec !== bRec) return aRec - bRec;
    return 0;
  });

  return maxCount > 0 ? ordered.slice(0, maxCount) : ordered;
}

/**
 * Toggles an app ID inside the pinned favorites list while respecting maxPins.
 */
export function togglePinnedAppId(
  favoriteIds: string[],
  appId: string,
  maxPins = DEFAULT_MAX_PINNED_APPS,
): { next: string[]; pinned: boolean; limitReached: boolean } {
  const clean = Array.isArray(favoriteIds) ? favoriteIds.filter(Boolean) : [];
  if (!appId) return { next: clean, pinned: false, limitReached: false };
  const idx = clean.indexOf(appId);
  if (idx >= 0) {
    return {
      next: clean.filter((id) => id !== appId),
      pinned: false,
      limitReached: false,
    };
  }
  if (clean.length >= maxPins) {
    return { next: clean, pinned: false, limitReached: true };
  }
  return { next: [...clean, appId], pinned: true, limitReached: false };
}

/**
 * Converts wheel deltas (mouse wheel or laptop two-finger scroll) into
 * discrete volume steps while carrying fractional trackpad accumulation.
 */
export function resolveWheelVolumeStep(
  deltaY: number,
  deltaX: number,
  accumulator: number,
  threshold = 18,
): { step: number; nextAccumulator: number } {
  const rawDelta =
    Math.abs(deltaX || 0) > Math.abs(deltaY || 0) ? deltaX : -(deltaY || 0);
  if (!rawDelta) return { step: 0, nextAccumulator: accumulator };
  if (Math.abs(rawDelta) >= 36) {
    return { step: Math.sign(rawDelta), nextAccumulator: 0 };
  }
  const combined = accumulator + rawDelta;
  if (Math.abs(combined) >= threshold) {
    const step = Math.trunc(combined / threshold);
    return { step, nextAccumulator: combined - step * threshold };
  }
  return { step: 0, nextAccumulator: combined };
}

/**
 * Unified keyboard shortcut resolver for desktop control across all TV brands.
 */
export function resolveShortcutAction(
  key: string,
  ctx: ShortcutContext,
): ShortcutCommand {
  if (ctx.isTypingInInput || ctx.isModalOpen) return null;

  if (ctx.isLaptopKeyboardLive) {
    if (key === 'Escape') return { type: 'exit_live_keyboard' };
    if (key === 'Backspace') return { type: 'delete_char' };
    if (key === 'Enter') return { type: 'ok' };
    if (key === 'ArrowUp') return { type: 'dpad', dir: 'UP' };
    if (key === 'ArrowDown') return { type: 'dpad', dir: 'DOWN' };
    if (key === 'ArrowLeft') return { type: 'dpad', dir: 'LEFT' };
    if (key === 'ArrowRight') return { type: 'dpad', dir: 'RIGHT' };
    if (key.length === 1 && !ctx.ctrlKey && !ctx.metaKey && !ctx.altKey) {
      return { type: 'type_char', char: key };
    }
    return null;
  }

  if (ctx.ctrlKey || ctx.metaKey || ctx.altKey) return null;

  if (key >= '1' && key <= '8') {
    return { type: 'app_slot', index: parseInt(key, 10) - 1 };
  }

  switch (key) {
    case 'ArrowUp':
      return { type: 'dpad', dir: 'UP' };
    case 'ArrowDown':
      return { type: 'dpad', dir: 'DOWN' };
    case 'ArrowLeft':
      return { type: 'dpad', dir: 'LEFT' };
    case 'ArrowRight':
      return { type: 'dpad', dir: 'RIGHT' };
    case 'Enter':
      return { type: 'ok' };
    case ' ':
      return { type: 'play_pause' };
    case '+':
    case '=':
      return { type: 'volume_step', delta: 1 };
    case '-':
    case '_':
      return { type: 'volume_step', delta: -1 };
    case 'm':
    case 'M':
      return { type: 'mute' };
    case 'p':
    case 'P':
      return { type: 'power' };
    case 'h':
    case 'H':
    case 'Home':
      return { type: 'home' };
    case 'r':
    case 'R':
      return { type: 'radial' };
    case 's':
    case 'S':
      return { type: 'quick_settings' };
    case 'v':
    case 'V':
      return { type: 'multi_view' };
    case 'o':
    case 'O':
      return { type: 'screen_off' };
    case 'i':
    case 'I':
      return { type: 'toggle_mini' };
    case '?':
      return { type: 'toggle_shortcuts_help' };
    case 'PageUp':
      return { type: 'ch_up' };
    case 'PageDown':
      return { type: 'ch_down' };
    case 'Escape':
      return { type: 'exit' };
    case 'Backspace':
      return { type: 'back' };
    default:
      return null;
  }
}

export function formatMiniTvSummary(
  tvName: string,
  volume: number,
  muted: boolean,
): string {
  const cleanName = (tvName || 'Smart TV').trim();
  const safeVol = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
  return muted ? `${cleanName} · Muted` : `${cleanName} · Vol ${safeVol}%`;
}
