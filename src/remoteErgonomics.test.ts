import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sortAndLimitPinnedApps,
  togglePinnedAppId,
  resolveWheelVolumeStep,
  resolveShortcutAction,
  formatMiniTvSummary,
} from './remoteErgonomics';

test('sortAndLimitPinnedApps places pinned favorites first in user order', () => {
  const apps = [
    { id: 'live', title: 'Live TV' },
    { id: 'yt', title: 'YouTube' },
    { id: 'nf', title: 'Netflix' },
    { id: 'pr', title: 'Prime Video' },
    { id: 'sp', title: 'Spotify' },
  ];
  const result = sortAndLimitPinnedApps(apps, ['pr', 'nf'], ['sp'], 4);
  assert.deepEqual(
    result.map((a) => a.id),
    ['pr', 'nf', 'sp', 'live'],
  );
});

test('togglePinnedAppId adds, removes, and enforces max pins', () => {
  const added = togglePinnedAppId(['a', 'b'], 'c', 3);
  assert.deepEqual(added, { next: ['a', 'b', 'c'], pinned: true, limitReached: false });

  const capped = togglePinnedAppId(['a', 'b', 'c'], 'd', 3);
  assert.deepEqual(capped, { next: ['a', 'b', 'c'], pinned: false, limitReached: true });

  const removed = togglePinnedAppId(['a', 'b', 'c'], 'b', 3);
  assert.deepEqual(removed, { next: ['a', 'c'], pinned: false, limitReached: false });
});

test('resolveWheelVolumeStep handles notched mouse wheel and fine trackpad deltas', () => {
  assert.deepEqual(resolveWheelVolumeStep(-120, 0, 0), { step: 1, nextAccumulator: 0 });
  assert.deepEqual(resolveWheelVolumeStep(120, 0, 0), { step: -1, nextAccumulator: 0 });

  const first = resolveWheelVolumeStep(-10, 0, 0, 18);
  assert.deepEqual(first, { step: 0, nextAccumulator: 10 });
  const second = resolveWheelVolumeStep(-10, 0, first.nextAccumulator, 18);
  assert.deepEqual(second, { step: 1, nextAccumulator: 2 });
});

test('resolveShortcutAction supports desktop nav, home, mini mode, help, and live typing', () => {
  const base = { isTypingInInput: false, isModalOpen: false, isLaptopKeyboardLive: false };
  assert.deepEqual(resolveShortcutAction('h', base), { type: 'home' });
  assert.deepEqual(resolveShortcutAction('H', base), { type: 'home' });
  assert.deepEqual(resolveShortcutAction('i', base), { type: 'toggle_mini' });
  assert.deepEqual(resolveShortcutAction('?', base), { type: 'toggle_shortcuts_help' });
  assert.deepEqual(resolveShortcutAction('3', base), { type: 'app_slot', index: 2 });
  assert.equal(resolveShortcutAction('p', { ...base, isTypingInInput: true }), null);
  assert.equal(resolveShortcutAction('m', { ...base, isModalOpen: true }), null);
  assert.equal(resolveShortcutAction('r', { ...base, metaKey: true }), null);

  assert.deepEqual(
    resolveShortcutAction('a', { ...base, isLaptopKeyboardLive: true }),
    { type: 'type_char', char: 'a' },
  );
  assert.deepEqual(
    resolveShortcutAction('Escape', { ...base, isLaptopKeyboardLive: true }),
    { type: 'exit_live_keyboard' },
  );
});

test('formatMiniTvSummary handles normal and muted states safely', () => {
  assert.equal(formatMiniTvSummary('LG OLED', 38.4, false), 'LG OLED · Vol 38%');
  assert.equal(formatMiniTvSummary('Samsung QLED', 140, true), 'Samsung QLED · Muted');
});
