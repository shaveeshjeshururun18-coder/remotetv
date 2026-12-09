import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HAPTIC_SPECS,
  HapticDispatcher,
  classifyVolumeHapticEvent,
  type HapticPattern,
} from './hapticFeedback.ts';

test('HAPTIC_SPECS differentiates D-Pad arrows from OK confirm and volume limits', () => {
  assert.deepEqual(HAPTIC_SPECS.dpad_dir.pattern, [12]);
  assert.deepEqual(HAPTIC_SPECS.dpad_hold.pattern, [7]);
  assert.ok(HAPTIC_SPECS.dpad_ok.pattern.length === 3, 'OK should use a distinct double pulse');
  assert.ok(HAPTIC_SPECS.vol_boundary.pattern.length === 3, 'Volume boundary should use a strong double bump');
  assert.notDeepEqual(HAPTIC_SPECS.mute_on.pattern, HAPTIC_SPECS.mute_off.pattern);
});

test('classifyVolumeHapticEvent distinguishes normal steps, 25/50/75 milestones, and 0/100 boundaries', () => {
  assert.equal(classifyVolumeHapticEvent(20, 21, 21), 'vol_step');
  assert.equal(classifyVolumeHapticEvent(24, 25, 25), 'vol_milestone');
  assert.equal(classifyVolumeHapticEvent(49, 50, 50), 'vol_milestone');
  assert.equal(classifyVolumeHapticEvent(76, 75, 75), 'vol_milestone');
  assert.equal(classifyVolumeHapticEvent(1, 0, 0), 'vol_boundary');
  assert.equal(classifyVolumeHapticEvent(99, 100, 100), 'vol_boundary');
  assert.equal(classifyVolumeHapticEvent(0, -1, 0), 'vol_boundary');
  assert.equal(classifyVolumeHapticEvent(100, 101, 100), 'vol_boundary');
  assert.equal(classifyVolumeHapticEvent(40, 40, 40), null);
});

test('HapticDispatcher prefers Android waveform, falls back to navigator.vibrate, enforces cooldowns and toggle', () => {
  const dispatcher = new HapticDispatcher(true);
  const waveformCalls: string[] = [];
  const webCalls: HapticPattern[] = [];

  const r1 = dispatcher.trigger(
    'dpad_ok',
    {
      androidVibratePattern: (csv) => waveformCalls.push(csv),
      navigatorVibrate: (p) => { webCalls.push(p); },
    },
    1000
  );
  assert.equal(r1.fired, true);
  assert.equal(r1.transport, 'android_waveform');
  assert.deepEqual(waveformCalls, ['18,28,12']);
  assert.equal(webCalls.length, 0);

  // Cooldown blocks immediate duplicate within 40ms
  const r2 = dispatcher.trigger(
    'dpad_ok',
    { navigatorVibrate: (p) => { webCalls.push(p); } },
    1015
  );
  assert.equal(r2.fired, false);
  assert.equal(r2.reason, 'cooldown');

  // After cooldown, web vibrate receives single number for 1-element patterns and array for multi-pulse
  const r3 = dispatcher.trigger(
    'dpad_dir',
    { navigatorVibrate: (p) => { webCalls.push(p); } },
    1020
  );
  assert.equal(r3.fired, true);
  assert.equal(r3.transport, 'web_vibrate');
  assert.equal(webCalls[0], 12);

  const r4 = dispatcher.trigger(
    'vol_boundary',
    { navigatorVibrate: (p) => { webCalls.push(p); } },
    1030
  );
  assert.equal(r4.fired, true);
  assert.deepEqual(webCalls[1], [22, 30, 22]);

  // Disabled dispatcher suppresses all events
  dispatcher.setEnabled(false);
  const r5 = dispatcher.trigger(
    'dpad_ok',
    { navigatorVibrate: (p) => { webCalls.push(p); } },
    2000
  );
  assert.equal(r5.fired, false);
  assert.equal(r5.reason, 'disabled');
});
