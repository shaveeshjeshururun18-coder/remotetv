import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACTIVITIES,
  DEFAULT_FAMILY_PROFILES,
  buildUniversalSearchSuggestions,
  clampVolumeForProfile,
  describeMacroStep,
  formatScheduleDateKey,
  hashProfilePin,
  isAppAllowedForProfile,
  isValidWebhookUrl,
  shouldTriggerSchedule,
  verifyProfilePin,
} from './universalHub';

test('clampVolumeForProfile enforces safe max volume caps', () => {
  const kids = DEFAULT_FAMILY_PROFILES.find((p) => p.id === 'prof_kids')!;
  const parents = DEFAULT_FAMILY_PROFILES.find((p) => p.id === 'prof_parents')!;

  assert.deepEqual(clampVolumeForProfile(60, kids), { volume: 35, wasCapped: true, cap: 35 });
  assert.deepEqual(clampVolumeForProfile(20, kids), { volume: 20, wasCapped: false, cap: 35 });
  assert.deepEqual(clampVolumeForProfile(88, parents), { volume: 88, wasCapped: false, cap: 100 });
  assert.deepEqual(clampVolumeForProfile(-5, parents), { volume: 0, wasCapped: false, cap: 100 });
});

test('isAppAllowedForProfile allows all apps for admin and filters kids profile', () => {
  const kids = DEFAULT_FAMILY_PROFILES.find((p) => p.id === 'prof_kids')!;
  const parents = DEFAULT_FAMILY_PROFILES.find((p) => p.id === 'prof_parents')!;

  assert.equal(isAppAllowedForProfile({ id: 'com.adult.app', title: 'Browser' }, parents), true);
  assert.equal(isAppAllowedForProfile({ id: 'youtube.leanback.v4', title: 'YouTube' }, kids), true);
  assert.equal(isAppAllowedForProfile({ id: 'com.webos.app.browser', title: 'Web Browser' }, kids), false);
});

test('profile PIN hashing and verification works deterministically', () => {
  const hash = hashProfilePin('2468');
  assert.equal(hash.startsWith('pin_'), true);
  assert.equal(verifyProfilePin('2468', hash), true);
  assert.equal(verifyProfilePin('9999', hash), false);
  assert.equal(verifyProfilePin('', null), true);
});

test('isValidWebhookUrl validates http/https and blocks metadata endpoints', () => {
  assert.equal(isValidWebhookUrl('http://192.168.1.50:8123/api/webhook/movie').ok, true);
  assert.equal(isValidWebhookUrl('https://home.example.com/hook').ok, true);
  assert.equal(isValidWebhookUrl('javascript:alert(1)').ok, false);
  assert.equal(isValidWebhookUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(isValidWebhookUrl('').ok, false);
});

test('shouldTriggerSchedule triggers once per matching minute and date', () => {
  const now = new Date(2026, 11, 19, 22, 30, 0);
  const dateKey = formatScheduleDateKey(now);
  const sched = {
    id: 'sch_1',
    name: 'Bedtime',
    timeHHMM: '22:30',
    actionType: 'sleep_all' as const,
    actionTarget: 'all',
    enabled: true,
    lastTriggeredDate: undefined as string | undefined,
  };
  assert.equal(shouldTriggerSchedule(sched, now), true);
  assert.equal(shouldTriggerSchedule({ ...sched, lastTriggeredDate: dateKey }, now), false);
  assert.equal(shouldTriggerSchedule({ ...sched, enabled: false }, now), false);
  assert.equal(shouldTriggerSchedule({ ...sched, timeHHMM: '22:31' }, now), false);
});

test('describeMacroStep creates human-readable step descriptions', () => {
  assert.equal(describeMacroStep({ id: '1', type: 'volume', value: '25' }), 'Set volume to 25%');
  assert.equal(describeMacroStep({ id: '2', type: 'delay', value: '800' }), 'Wait 800 ms');
  assert.equal(describeMacroStep({ id: '3', type: 'ir_code', value: 'soundbar:power' }), 'Send IR: soundbar:power');
  assert.equal(describeMacroStep({ id: '4', type: 'input', value: 'HDMI_2', label: 'Switch to Soundbar' }), 'Switch to Soundbar');
});

test('buildUniversalSearchSuggestions returns cross-app searches and matching hub items', () => {
  const res = buildUniversalSearchSuggestions('Inception', {
    activities: DEFAULT_ACTIVITIES,
    profiles: DEFAULT_FAMILY_PROFILES,
    rooms: [{ id: 'room_1', name: 'Living Room', tvIps: ['192.168.1.10'] }],
    webhooks: [{ id: 'wh_1', name: 'Dim Lights', url: 'http://192.168.1.2/hook', method: 'POST', bodyJson: '{}' }],
  });
  const badges = res.map((r) => r.badge);
  assert.equal(badges.includes('YouTube'), true);
  assert.equal(badges.includes('Netflix'), true);
  assert.equal(badges.includes('Prime'), true);
  assert.equal(badges.includes('Spotify'), true);

  const actRes = buildUniversalSearchSuggestions('Movie', {
    activities: DEFAULT_ACTIVITIES,
    profiles: DEFAULT_FAMILY_PROFILES,
  });
  assert.equal(actRes.some((r) => r.category === 'activity' && r.title.includes('Movie Night')), true);

  const kidsRes = buildUniversalSearchSuggestions('Kids', {
    profiles: DEFAULT_FAMILY_PROFILES,
  });
  assert.equal(kidsRes.some((r) => r.category === 'profile' && r.title.includes('Kids')), true);
});
