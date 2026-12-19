export type MobileAppCategory = 'all' | 'favorites' | 'streaming' | 'media';

export interface MobileTvAppItem {
    id: string;
    title: string;
}

const STREAMING_KEYWORDS = [
    'netflix',
    'youtube',
    'prime',
    'amazon',
    'hotstar',
    'disney',
    'jio',
    'sonyliv',
    'sony',
    'zee',
    'hulu',
    'apple tv',
    'max',
    'plex',
    'spotify',
];

const MEDIA_KEYWORDS = [
    'live tv',
    'livetv',
    'music',
    'photo',
    'video',
    'browser',
    'web',
    'media',
    'hdmi',
    'gallery',
];

export const DEFAULT_MOBILE_FAVORITE_KEYWORDS = [
    'netflix',
    'youtube',
    'prime',
    'live tv',
];

export function classifyMobileTvApp(app: MobileTvAppItem): 'streaming' | 'media' {
    const haystack = `${app.title || ''} ${app.id || ''}`.toLowerCase();
    if (STREAMING_KEYWORDS.some((kw) => haystack.includes(kw))) {
        return 'streaming';
    }
    if (MEDIA_KEYWORDS.some((kw) => haystack.includes(kw))) {
        return 'media';
    }
    return 'media';
}

export function getDefaultFavoriteAppIds(apps: MobileTvAppItem[]): string[] {
    const matched: string[] = [];
    for (const app of apps) {
        const haystack = `${app.title || ''} ${app.id || ''}`.toLowerCase();
        if (DEFAULT_MOBILE_FAVORITE_KEYWORDS.some((kw) => haystack.includes(kw))) {
            matched.push(app.id);
        }
    }
    return matched.length > 0 ? matched : apps.slice(0, 4).map((a) => a.id);
}

export function toggleFavoriteAppId(currentIds: string[], appId: string): string[] {
    const cleanId = String(appId || '').trim();
    if (!cleanId) return [...currentIds];
    const exists = currentIds.includes(cleanId);
    if (exists) {
        return currentIds.filter((id) => id !== cleanId);
    }
    return [...currentIds, cleanId];
}

export function recordRecentAppLaunch(
    recentIds: string[],
    appId: string,
    maxItems = 6
): string[] {
    const cleanId = String(appId || '').trim();
    if (!cleanId) return [...recentIds];
    const deduped = recentIds.filter((id) => id !== cleanId);
    return [cleanId, ...deduped].slice(0, Math.max(1, maxItems));
}

export function filterMobileTvApps(
    apps: MobileTvAppItem[],
    options: {
        category: MobileAppCategory;
        query: string;
        favoriteIds: string[];
    }
): MobileTvAppItem[] {
    const favSet = new Set(options.favoriteIds);
    const normalizedQuery = (options.query || '').trim().toLowerCase();

    const filtered = apps.filter((app) => {
        if (options.category === 'favorites' && !favSet.has(app.id)) {
            return false;
        }
        if (options.category === 'streaming' && classifyMobileTvApp(app) !== 'streaming') {
            return false;
        }
        if (options.category === 'media' && classifyMobileTvApp(app) !== 'media') {
            return false;
        }
        if (normalizedQuery) {
            const haystack = `${app.title || ''} ${app.id || ''}`.toLowerCase();
            return haystack.includes(normalizedQuery);
        }
        return true;
    });

    // Keep favorites prioritized first in 'all' view without disturbing relative order
    if (options.category === 'all' && !normalizedQuery) {
        return [...filtered].sort((a, b) => {
            const aFav = favSet.has(a.id) ? 0 : 1;
            const bFav = favSet.has(b.id) ? 0 : 1;
            return aFav - bFav;
        });
    }

    return filtered;
}
