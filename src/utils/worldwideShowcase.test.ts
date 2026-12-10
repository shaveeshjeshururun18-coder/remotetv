import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLDWIDE_PREVIEW_COMMANDS,
  getNextPreviewCommand,
  getMobileRelayBadgeState,
} from './worldwideShowcase';

test('getNextPreviewCommand cycles deterministically through all preview actions', () => {
  const first = getNextPreviewCommand(-1);
  assert.equal(first.nextIndex, 0);
  assert.equal(first.command.id, WORLDWIDE_PREVIEW_COMMANDS[0].id);

  const second = getNextPreviewCommand(first.nextIndex);
  assert.equal(second.nextIndex, 1);
  assert.equal(second.command.id, WORLDWIDE_PREVIEW_COMMANDS[1].id);

  const wrap = getNextPreviewCommand(WORLDWIDE_PREVIEW_COMMANDS.length - 1);
  assert.equal(wrap.nextIndex, 0);
  assert.equal(wrap.command.id, WORLDWIDE_PREVIEW_COMMANDS[0].id);
});

test('getNextPreviewCommand handles invalid or non-finite indices gracefully', () => {
  const fromNaN = getNextPreviewCommand(Number.NaN);
  assert.equal(fromNaN.nextIndex, 0);
  assert.equal(fromNaN.command.id, 'power_off');
});

test('getMobileRelayBadgeState returns accurate label and tone per cloud relay state', () => {
  assert.deepEqual(getMobileRelayBadgeState('local', false, false), {
    label: 'Anywhere',
    ariaLabel: 'Control TV From Anywhere — Set up 4G/5G Cloud Relay',
    tone: 'idle',
  });

  assert.deepEqual(getMobileRelayBadgeState('home_bridge', true, false), {
    label: 'Bridge',
    ariaLabel: 'Home Bridge Relay Active — Manage Worldwide Control',
    tone: 'bridge',
  });

  assert.deepEqual(getMobileRelayBadgeState('global_remote', false, true), {
    label: 'Global',
    ariaLabel: 'Worldwide Cloud Remote Active — Manage Connection',
    tone: 'global',
  });

  // Standby home bridge falls back to idle "Anywhere" invite
  assert.equal(getMobileRelayBadgeState('home_bridge', false, false).tone, 'idle');
});
