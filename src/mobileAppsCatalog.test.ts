import test from 'node:test';
import assert from 'node:assert/strict';
import {
    classifyMobileTvApp,
    filterMobileTvApps,
    getDefaultFavoriteAppIds,
    recordRecentAppLaunch,
    toggleFavoriteAppId,
    type MobileTvAppItem,
} from './mobileAppsCatalog';

const SAMPLE_APPS: MobileTvAppItem[] = [
    { id: 'com.hotstar.app', title: 'Hotstar' },
    { id: 'com.jio.cinema', title: 'JioCinema' },
    { id: 'com.webos.app.livetv', title: 'Live TV' },
    { id: 'com.webos.app.music', title: 'Music' },
    { id: 'netflix', title: 'Netflix' },
    { id: 'com.webos.app.photovideo', title: 'Photo & Video' },
    { id: 'amazon', title: 'Prime Video' },
    { id: 'com.sonyliv.app', title: 'SonyLIV' },
    { id: 'com.webos.app.browser', title: 'Web Browser' },
    { id: 'youtube.leanback.v4', title: 'YouTube' },
];

test('classifyMobileTvApp separates streaming services from TV & media apps', () => {
    assert.equal(classifyMobileTvApp({ id: 'netflix', title: 'Netflix' }), 'streaming');
    assert.equal(classifyMobileTvApp({ id: 'youtube.leanback.v4', title: 'YouTube' }), 'streaming');
    assert.equal(classifyMobileTvApp({ id: 'com.webos.app.livetv', title: 'Live TV' }), 'media');
    assert.equal(classifyMobileTvApp({ id: 'com.webos.app.browser', title: 'Web Browser' }), 'media');
});

test('getDefaultFavoriteAppIds picks core streaming and live TV apps', () => {
    const defaults = getDefaultFavoriteAppIds(SAMPLE_APPS);
    assert.deepEqual(defaults, [
        'com.webos.app.livetv',
        'netflix',
        'amazon',
        'youtube.leanback.v4',
    ]);
});

test('toggleFavoriteAppId adds and removes favorite IDs deterministically', () => {
    const added = toggleFavoriteAppId(['netflix'], 'youtube.leanback.v4');
    assert.deepEqual(added, ['netflix', 'youtube.leanback.v4']);

    const removed = toggleFavoriteAppId(added, 'netflix');
    assert.deepEqual(removed, ['youtube.leanback.v4']);
});

test('recordRecentAppLaunch moves latest app to front and caps length', () => {
    const step1 = recordRecentAppLaunch(['netflix', 'amazon'], 'youtube.leanback.v4', 3);
    assert.deepEqual(step1, ['youtube.leanback.v4', 'netflix', 'amazon']);

    const step2 = recordRecentAppLaunch(step1, 'amazon', 3);
    assert.deepEqual(step2, ['amazon', 'youtube.leanback.v4', 'netflix']);

    const step3 = recordRecentAppLaunch(step2, 'com.hotstar.app', 3);
    assert.deepEqual(step3, ['com.hotstar.app', 'amazon', 'youtube.leanback.v4']);
});

test('filterMobileTvApps supports categories, favorites, and live search', () => {
    const favs = ['netflix', 'youtube.leanback.v4'];

    const onlyFavs = filterMobileTvApps(SAMPLE_APPS, {
        category: 'favorites',
        query: '',
        favoriteIds: favs,
    });
    assert.deepEqual(onlyFavs.map((a) => a.title), ['Netflix', 'YouTube']);

    const streaming = filterMobileTvApps(SAMPLE_APPS, {
        category: 'streaming',
        query: '',
        favoriteIds: favs,
    });
    assert.equal(streaming.length, 6);

    const media = filterMobileTvApps(SAMPLE_APPS, {
        category: 'media',
        query: '',
        favoriteIds: favs,
    });
    assert.deepEqual(media.map((a) => a.title), ['Live TV', 'Music', 'Photo & Video', 'Web Browser']);

    const search = filterMobileTvApps(SAMPLE_APPS, {
        category: 'all',
        query: 'you',
        favoriteIds: favs,
    });
    assert.deepEqual(search.map((a) => a.title), ['YouTube']);

    const prioritizedAll = filterMobileTvApps(SAMPLE_APPS, {
        category: 'all',
        query: '',
        favoriteIds: favs,
    });
    assert.deepEqual(prioritizedAll.slice(0, 2).map((a) => a.title), ['Netflix', 'YouTube']);
});
