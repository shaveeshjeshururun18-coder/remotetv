import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ONBOARDING_ROOMS,
  ONBOARDING_STEPS,
  createOnboardingStateMachine,
  formatSavedTvConnection,
  getBrandOnboardingProfile,
  getBrandTroubleshootingChecklist,
  listOnboardingBrands,
  parseSavedTvConnection,
  shouldShowFirstTimeOnboarding,
  validateOnboardingManualIp,
  validatePairingCode,
} from './onboardingFlow';

test('shouldShowFirstTimeOnboarding shows on first visit, respects completion flag and autostart=1', () => {
  assert.equal(shouldShowFirstTimeOnboarding({ completedFlag: null, searchQuery: '' }), true);
  assert.equal(shouldShowFirstTimeOnboarding({ completedFlag: '1', searchQuery: '' }), false);
  assert.equal(shouldShowFirstTimeOnboarding({ completedFlag: 'true', searchQuery: '' }), false);
  assert.equal(shouldShowFirstTimeOnboarding({ completedFlag: null, searchQuery: '?autostart=1' }), false);
  assert.equal(shouldShowFirstTimeOnboarding({ completedFlag: null, searchQuery: '?skipOnboarding=1' }), false);
  assert.equal(shouldShowFirstTimeOnboarding({ completedFlag: '1', searchQuery: '?onboarding=1' }), true);
});

test('getBrandOnboardingProfile resolves all major TV brands and aliases cleanly', () => {
  const brands = listOnboardingBrands();
  assert.ok(brands.length >= 7);

  assert.equal(getBrandOnboardingProfile('lg').pairingMethod, 'allow');
  assert.equal(getBrandOnboardingProfile('samsung').defaultPort, 8002);
  assert.equal(getBrandOnboardingProfile('sony').pairingMethod, 'psk');
  assert.equal(getBrandOnboardingProfile('roku').pairingMethod, 'instant');
  assert.equal(getBrandOnboardingProfile('google_tv').id, 'android_tv');
  assert.equal(getBrandOnboardingProfile('androidtv').id, 'android_tv');
  assert.equal(getBrandOnboardingProfile('google').id, 'android_tv');
  assert.equal(getBrandOnboardingProfile('mitv').id, 'android_tv');
  assert.equal(getBrandOnboardingProfile('xiaomi').id, 'android_tv');
  assert.equal(getBrandOnboardingProfile('', 'Google TV Streamer (Living Room)').id, 'android_tv');
  assert.equal(getBrandOnboardingProfile('', 'Xiaomi Mi TV Q1 75 (Media Room)').id, 'android_tv');
  assert.equal(getBrandOnboardingProfile('firetv').id, 'fire_tv');
  assert.equal(getBrandOnboardingProfile('vidaa').id, 'hisense');
  assert.equal(getBrandOnboardingProfile('unknown_brand').id, 'lg');
});

test('validateOnboardingManualIp validates IPv4 addresses and returns clear messages', () => {
  assert.equal(validateOnboardingManualIp('192.168.1.24').ok, true);
  assert.equal(validateOnboardingManualIp(' 10.0.0.5 ').normalized, '10.0.0.5');
  assert.equal(validateOnboardingManualIp('').ok, false);
  assert.equal(validateOnboardingManualIp('192.168.1').ok, false);
  assert.equal(validateOnboardingManualIp('192.168.1.999').ok, false);
  assert.equal(validateOnboardingManualIp('192.168.abc.1').ok, false);
});

test('validatePairingCode enforces PIN/PSK only for brands that require one', () => {
  assert.equal(validatePairingCode('roku', '').ok, true);
  assert.equal(validatePairingCode('lg', '').ok, true);
  assert.equal(validatePairingCode('samsung', '').ok, true);
  assert.equal(validatePairingCode('hisense', '').ok, false);
  assert.equal(validatePairingCode('hisense', '12').ok, false);
  assert.equal(validatePairingCode('hisense', '4829').ok, true);
  assert.equal(validatePairingCode('sony', '').ok, false);
  assert.equal(validatePairingCode('sony', '0000').ok, true);
});

test('createOnboardingStateMachine transitions cleanly across welcome -> connect -> pair -> ready', () => {
  const sm = createOnboardingStateMachine({ theme: 'dark', mode: 'simple' });
  assert.equal(sm.getState().stepId, 'welcome');
  assert.equal(ONBOARDING_STEPS.length, 4);

  sm.next();
  assert.equal(sm.getState().stepId, 'connect');

  sm.selectDevice({ ip: '192.168.1.44', brand: 'roku', name: 'Living Room Roku' });
  assert.equal(sm.getState().selectedBrand, 'roku');
  assert.equal(sm.getState().manualIp, '192.168.1.44');

  sm.next();
  assert.equal(sm.getState().stepId, 'pair');
  sm.markPaired();
  assert.equal(sm.getState().paired, true);

  sm.next();
  assert.equal(sm.getState().stepId, 'ready');
  sm.setPreferences({ theme: 'light', mode: 'pro' });
  assert.deepEqual(sm.getState().preferences, { theme: 'light', mode: 'pro' });

  sm.complete();
  assert.equal(sm.getState().completed, true);
  assert.equal(sm.getState().skipped, false);

  sm.reset();
  assert.equal(sm.getState().stepId, 'welcome');
  assert.equal(sm.getState().completed, false);

  sm.skip();
  assert.equal(sm.getState().completed, true);
  assert.equal(sm.getState().skipped, true);
});

test('getBrandTroubleshootingChecklist returns brand-specific TV setting paths and tips', () => {
  const lg = getBrandTroubleshootingChecklist('lg');
  assert.equal(lg.brandId, 'lg');
  assert.match(lg.tvSettingPath, /LG Connect Apps/i);
  assert.ok(lg.tips.length >= 3);

  const sony = getBrandTroubleshootingChecklist('sony');
  assert.match(sony.tvSettingPath, /Pre-Shared Key/i);

  const fire = getBrandTroubleshootingChecklist('firetv');
  assert.equal(fire.brandId, 'fire_tv');
  assert.match(fire.tvSettingPath, /ADB Debugging/i);

  const xiaomi = getBrandTroubleshootingChecklist('mitv', 'Xiaomi Mi TV Q1 75');
  assert.equal(xiaomi.brandId, 'android_tv');
  assert.ok(xiaomi.tips.length >= 3);
});

test('formatSavedTvConnection and parseSavedTvConnection persist and validate saved TVs cleanly', () => {
  assert.ok(ONBOARDING_ROOMS.includes('Living Room'));
  const saved = formatSavedTvConnection(
    { ip: '192.168.1.44', brand: 'roku', name: 'Roku Ultra', paired: true },
    'Bedroom',
    '2026-12-08T04:00:00.000Z'
  );
  assert.equal(saved.room, 'Bedroom');
  assert.equal(saved.brand, 'roku');

  const roundTrip = parseSavedTvConnection(JSON.stringify(saved));
  assert.deepEqual(roundTrip, saved);

  assert.equal(parseSavedTvConnection('not-json'), null);
  assert.equal(parseSavedTvConnection(JSON.stringify({ ip: '999.1.1.1', brand: 'lg' })), null);
});

test('state machine records room selection and live remote test actions cleanly', () => {
  const sm = createOnboardingStateMachine();
  assert.equal(sm.getState().room, 'Living Room');
  assert.equal(sm.getState().testConfirmed, false);

  sm.setRoom('Media Room');
  assert.equal(sm.getState().room, 'Media Room');

  sm.recordRemoteTest('vol_up');
  sm.recordRemoteTest('mute');
  sm.recordRemoteTest('vol_up');
  assert.deepEqual(sm.getState().testedActions, ['vol_up', 'mute']);
  assert.equal(sm.getState().testConfirmed, true);

  sm.reset();
  assert.deepEqual(sm.getState().testedActions, []);
  assert.equal(sm.getState().testConfirmed, false);
});
