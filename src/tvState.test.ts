import test from 'node:test';
import assert from 'node:assert/strict';
import { VirtualLgTvController, clampVolume, sanitizeFilename, parseYouTubeTarget, buildBrandCommand } from './tvState';

test('clampVolume enforces 0..100 range and handles non-finite input', () => {
  assert.equal(clampVolume(-5), 0);
  assert.equal(clampVolume(150), 100);
  assert.equal(clampVolume(42.6), 43);
  assert.equal(clampVolume(Number.NaN), 20);
});

test('volume up, down, set, and mute toggle update TV state cleanly', () => {
  const tv = new VirtualLgTvController();
  assert.equal(tv.snapshot().volume, 20);
  assert.equal(tv.snapshot().muted, false);

  const up = tv.applyAction({ action: 'vol_up' });
  assert.equal(up.ok, true);
  assert.equal(up.volume, 21);

  const down = tv.applyAction({ action: 'vol_down' });
  assert.equal(down.ok, true);
  assert.equal(down.volume, 20);

  tv.applyAction({ action: 'mute_toggle' });
  assert.equal(tv.snapshot().muted, true);

  tv.applyAction({ action: 'vol_set', value: 35 });
  assert.equal(tv.snapshot().volume, 35);
  assert.equal(tv.snapshot().muted, false);
});

test('power toggle and screen off/on transitions work as expected', () => {
  const tv = new VirtualLgTvController();
  assert.equal(tv.snapshot().power, 'on');

  tv.applyAction({ action: 'power_toggle' });
  assert.equal(tv.snapshot().power, 'off');
  assert.equal(tv.snapshot().screen, 'off');

  tv.applyAction({ action: 'power_toggle' });
  assert.equal(tv.snapshot().power, 'on');
  assert.equal(tv.snapshot().screen, 'on');

  tv.applyAction({ action: 'screen_off' });
  assert.equal(tv.snapshot().screen, 'off');
  tv.applyAction({ action: 'screen_on' });
  assert.equal(tv.snapshot().screen, 'on');
});

test('app launch, input switch, key commands, and uninstall protection work', () => {
  const tv = new VirtualLgTvController();

  tv.applyAction({ action: 'app', id: 'youtube.leanback.v4' });
  assert.equal(tv.snapshot().app_id, 'youtube.leanback.v4');
  assert.equal(tv.snapshot().app, 'YouTube');

  tv.applyAction({ action: 'input', id: 'HDMI_2' });
  assert.equal(tv.snapshot().app_id, 'com.webos.app.hdmi2');
  assert.equal(tv.snapshot().app, 'HDMI 2 (ARC Soundbar)');

  tv.applyAction({ action: 'key', key: 'ENTER' });
  assert.equal(tv.snapshot().last_key, 'ENTER');

  const blocked = tv.applyAction({ action: 'uninstall', id: 'com.webos.app.livetv', title: 'Live TV' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 400);

  const removed = tv.applyAction({ action: 'uninstall', id: 'com.sonyliv', title: 'SonyLIV' });
  assert.equal(removed.ok, true);
  assert.equal(removed.method, 'direct');
  assert.equal(tv.getMeta().apps.some((a) => a.id === 'com.sonyliv'), false);
});

test('discover switches active TV and notification toggle gates toast delivery', () => {
  const tv = new VirtualLgTvController();
  const skipped = tv.sendNotification('Dinner ready');
  assert.equal(skipped.skipped, true);

  tv.setNotifyEnabled(true);
  const sent = tv.sendNotification('Dinner ready');
  assert.equal(sent.ok, true);
  assert.equal(tv.snapshot().last_toast, 'Dinner ready');

  const switched = tv.discover('192.168.1.14', true);
  assert.equal(switched.ok, true);
  assert.equal(tv.snapshot().host, '192.168.1.14');
  assert.equal(tv.snapshot().model, 'OLED55C2');

  const listing = tv.listTvs();
  assert.equal(listing.tvs.length, 5);
  assert.equal(listing.active_host, '192.168.1.14');
  assert.equal(listing.tvs.find((t) => t.ip === '192.168.1.14')?.active, true);
  assert.equal(listing.tvs.find((t) => t.ip === '192.168.1.31')?.brand, 'samsung');
  assert.equal(listing.tvs.find((t) => t.ip === '192.168.1.44')?.brand, 'roku');
  assert.equal(listing.tvs.find((t) => t.ip === '192.168.1.52')?.brand, 'sony');
});

test('mouse pointer operations clamp coordinates and reject invalid op', () => {
  const tv = new VirtualLgTvController();
  const moved = tv.applyMouse({ op: 'move', dx: 100, dy: -50 });
  assert.equal(moved.ok, true);
  assert.equal(moved.x, 1060);
  assert.equal(moved.y, 490);

  const invalid = tv.applyMouse({ op: 'invalid' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 400);
});

test('sanitizeFilename strips unsafe path traversal characters', () => {
  assert.equal(sanitizeFilename('../movie clip (1).mp4'), '.._movie_clip__1_.mp4');
});

test('123 numpad digit keys and CH_UP/CH_DOWN tune Live TV channels', () => {
  const tv = new VirtualLgTvController();
  tv.applyAction({ action: 'key', key: '1' });
  tv.applyAction({ action: 'key', key: '0' });
  tv.applyAction({ action: 'key', key: '5' });
  assert.equal(tv.snapshot().channel, '105 Music Hits');
  assert.equal(tv.snapshot().app_id, 'com.webos.app.livetv');

  tv.applyAction({ action: 'key', key: 'CH_DOWN' });
  assert.equal(tv.snapshot().channel, '104 Discovery Science');
  tv.applyAction({ action: 'key', key: 'CH_UP' });
  assert.equal(tv.snapshot().channel, '105 Music Hits');
});

test('parseYouTubeTarget parses watch, short, shorts URLs and plain search queries', () => {
  assert.equal(parseYouTubeTarget('   '), null);

  const watch = parseYouTubeTarget('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');
  assert.equal(watch?.mode, 'video');
  assert.equal(watch?.videoId, 'dQw4w9WgXcQ');
  assert.equal(watch?.contentTarget, 'v=dQw4w9WgXcQ');

  const shortUrl = parseYouTubeTarget('https://youtu.be/abc123DEF45');
  assert.equal(shortUrl?.mode, 'video');
  assert.equal(shortUrl?.videoId, 'abc123DEF45');

  const shorts = parseYouTubeTarget('https://youtube.com/shorts/Zxy98765432');
  assert.equal(shorts?.mode, 'video');
  assert.equal(shorts?.videoId, 'Zxy98765432');

  const search = parseYouTubeTarget('lofi beats to study');
  assert.equal(search?.mode, 'search');
  assert.equal(search?.contentTarget, 'https://www.youtube.com/results?search_query=lofi%20beats%20to%20study');
});

test('youtube_launch, picture_setting, sleep_timer, and ime_toggle update state accurately', () => {
  const tv = new VirtualLgTvController();

  const yt = tv.applyAction({ action: 'youtube_launch', query: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(yt.ok, true);
  assert.equal(yt.target?.videoId, 'dQw4w9WgXcQ');
  assert.equal(tv.snapshot().app_id, 'youtube.leanback.v4');

  const pic = tv.applyAction({ action: 'picture_setting', key: 'backlight', value: 140 });
  assert.equal(pic.ok, true);
  assert.equal(tv.snapshot().picture_settings.backlight, 100);

  const picBatch = tv.applyAction({
    action: 'picture_setting',
    settings: { contrast: 72, brightness: -10, color: 60 },
  });
  assert.equal(picBatch.ok, true);
  assert.equal(tv.snapshot().picture_settings.contrast, 72);
  assert.equal(tv.snapshot().picture_settings.brightness, 0);
  assert.equal(tv.snapshot().picture_settings.color, 60);

  const sleep = tv.applyAction({ action: 'sleep_timer', minutes: 30 });
  assert.equal(sleep.ok, true);
  assert.ok(typeof tv.snapshot().sleep_timer_end === 'number' && tv.snapshot().sleep_timer_end! > Date.now());

  tv.applyAction({ action: 'sleep_timer', minutes: 0 });
  assert.equal(tv.snapshot().sleep_timer_end, null);

  tv.applyAction({ action: 'ime_toggle', active: true });
  assert.equal(tv.snapshot().ime_active, true);
  tv.applyAction({ action: 'power_off' });
  assert.equal(tv.snapshot().ime_active, false);
});

test('multi-brand TV switching and universal protocol command builder support LG, Samsung, Roku, Sony, Android TV', () => {
  const tv = new VirtualLgTvController();
  tv.discover('192.168.1.31', false);
  assert.equal(tv.snapshot().brand, 'samsung');
  assert.equal(tv.snapshot().brand_label, 'Samsung');
  assert.equal(tv.snapshot().webos, 'Tizen OS 7.0');

  tv.discover('192.168.1.99', true, 'androidtv');
  assert.equal(tv.snapshot().brand, 'androidtv');
  assert.equal(tv.snapshot().brand_label, 'Android TV');

  const sam = buildBrandCommand('samsung', 'vol_up');
  assert.equal(sam.transport, 'ws');
  assert.equal((sam.payload?.params as Record<string, unknown>)?.DataOfCmd, 'KEY_VOLUP');

  const roku = buildBrandCommand('roku', 'youtube_launch', { query: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(roku.transport, 'http');
  assert.equal(roku.endpoint, '/launch/837?contentId=dQw4w9WgXcQ');

  const sony = buildBrandCommand('sony', 'vol_down');
  assert.equal(sony.endpoint, '/sony/audio');

  const atv = buildBrandCommand('androidtv', 'key', { key: 'HOME' });
  assert.equal(atv.payload?.keycode, 'KEYCODE_HOME');
});



