import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHouseholdAudioPreset,
  applySafeVolumeCap,
  createDefaultAudioMemoryState,
  normalizeSourceKey,
  parseAudioMemoryState,
  recordLearnedAudioSetting,
  resolveSourceAudioRecall,
  serializeAudioMemoryState,
} from './audioMemory';

test('normalizeSourceKey maps brand app IDs and HDMI inputs to canonical keys', () => {
  assert.equal(normalizeSourceKey('app', 'youtube.leanback.v4'), 'app:youtube');
  assert.equal(normalizeSourceKey('app', 'com.leanback.v4'), 'app:netflix');
  assert.equal(normalizeSourceKey('app', 'Netflix'), 'app:netflix');
  assert.equal(normalizeSourceKey('app', 'amazon'), 'app:prime_video');
  assert.equal(normalizeSourceKey('app', 'in.startv.hotstar'), 'app:hotstar');
  assert.equal(normalizeSourceKey('app', 'com.webos.app.livetv'), 'app:livetv');
  assert.equal(normalizeSourceKey('input', 'HDMI_1'), 'input:hdmi_1');
  assert.equal(normalizeSourceKey('input', 'HDMI 2 (ARC)'), 'input:hdmi_2');
});

test('applySafeVolumeCap clamps volume only when safe cap is enabled', () => {
  assert.deepEqual(applySafeVolumeCap(78, { safeCapEnabled: false, safeCapMax: 35 }), {
    volume: 78,
    wasCapped: false,
    capMax: null,
  });

  assert.deepEqual(applySafeVolumeCap(78, { safeCapEnabled: true, safeCapMax: 35 }), {
    volume: 35,
    wasCapped: true,
    capMax: 35,
  });

  assert.deepEqual(applySafeVolumeCap(22, { safeCapEnabled: true, safeCapMax: 35 }), {
    volume: 22,
    wasCapped: false,
    capMax: 35,
  });
});

test('resolveSourceAudioRecall restores saved app volume/sound and respects safe cap', () => {
  const base = createDefaultAudioMemoryState(1000);
  const recallNormal = resolveSourceAudioRecall(base, 'app:netflix');
  assert.equal(recallNormal.shouldApply, true);
  assert.equal(recallNormal.volume, 44);
  assert.equal(recallNormal.soundMode, 'Cinema');
  assert.equal(recallNormal.wasCapped, false);

  const cappedState = { ...base, safeCapEnabled: true, safeCapMax: 30 };
  const recallCapped = resolveSourceAudioRecall(cappedState, 'app:netflix');
  assert.equal(recallCapped.shouldApply, true);
  assert.equal(recallCapped.volume, 30);
  assert.equal(recallCapped.wasCapped, true);

  const disabledRecall = { ...base, autoRecall: false };
  assert.equal(resolveSourceAudioRecall(disabledRecall, 'app:netflix').shouldApply, false);
});

test('recordLearnedAudioSetting updates profile when autoLearn is on or force is true', () => {
  const base = createDefaultAudioMemoryState(1000);
  const learned = recordLearnedAudioSetting(base, 'app:youtube', {
    volume: 18,
    soundMode: 'Music',
    now: 2000,
  });
  assert.equal(learned.profiles['app:youtube'].volume, 18);
  assert.equal(learned.profiles['app:youtube'].soundMode, 'Music');

  const noAuto = { ...base, autoLearn: false };
  const ignored = recordLearnedAudioSetting(noAuto, 'app:youtube', { volume: 90, now: 3000 });
  assert.equal(ignored.profiles['app:youtube'].volume, base.profiles['app:youtube'].volume);

  const forced = recordLearnedAudioSetting(noAuto, 'app:youtube', { volume: 33, force: true, now: 3000 });
  assert.equal(forced.profiles['app:youtube'].volume, 33);
});

test('household presets and persistence serialize/parse safely with corruption recovery', () => {
  const base = createDefaultAudioMemoryState(1000);
  const night = applyHouseholdAudioPreset(base, 'night', 2000);
  assert.equal(night.safeCapEnabled, true);
  assert.equal(night.safeCapMax, 28);

  const kids = applyHouseholdAudioPreset(base, 'kids', 2000);
  assert.equal(kids.safeCapEnabled, true);
  assert.equal(kids.safeCapMax, 35);

  const raw = serializeAudioMemoryState(kids);
  const restored = parseAudioMemoryState(raw, 3000);
  assert.equal(restored.safeCapEnabled, true);
  assert.equal(restored.safeCapMax, 35);
  assert.equal(restored.profiles['app:netflix'].volume, 44);

  const recovered = parseAudioMemoryState('{broken json', 4000);
  assert.equal(recovered.autoRecall, true);
  assert.equal(recovered.safeCapEnabled, false);
  assert.ok(recovered.profiles['app:youtube']);
});
