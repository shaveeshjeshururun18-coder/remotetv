import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getHiddenFeaturesForBrand,
  getSupportedFeaturesForBrand,
  getTvFeatureCapabilities,
  isFeatureSupportedForBrand,
} from './tvFeatureCapabilities.ts';

test('LG webOS supports all core and LG-exclusive features while hiding other brands exclusive controls', () => {
  const caps = getTvFeatureCapabilities('lg');
  assert.equal(caps.power, true);
  assert.equal(caps.volume, true);
  assert.equal(caps.absoluteVolume, true);
  assert.equal(caps.directPictureControl, true);
  assert.equal(caps.directSoundControl, true);
  assert.equal(caps.soundOutput, true);
  assert.equal(caps.screenOff, true);
  assert.equal(caps.pointer, true);
  assert.equal(caps.toastMessage, true);
  assert.equal(caps.mediaCast, true);
  assert.equal(caps.lgHardwareSpecs, true);
  assert.equal(caps.lgGameOptimizer, true);
  assert.equal(caps.tvScreenshot, true);
  assert.equal(caps.dlnaCast, true);
  assert.equal(caps.liveChannelGuide, true);
  assert.deepEqual(getHiddenFeaturesForBrand('lg'), [
    'androidRemoteV2',
    'samsungArtMode',
    'philipsAmbilight',
    'sonyDualAudio',
    'rokuFindRemote',
    'vizioPinPair',
  ]);
});

test('Samsung Tizen hides unsupported LG/direct-AV/pointer/slider controls while keeping textInput & mediaCast', () => {
  const caps = getTvFeatureCapabilities('samsung');
  assert.equal(caps.power, true);
  assert.equal(caps.volume, true);
  assert.equal(caps.dpad, true);
  assert.equal(caps.textInput, true);
  assert.equal(caps.youtubeDeepLink, true);
  assert.equal(caps.mediaCast, true);

  assert.equal(caps.absoluteVolume, false);
  assert.equal(caps.directPictureControl, false);
  assert.equal(caps.directSoundControl, false);
  assert.equal(caps.soundOutput, false);
  assert.equal(caps.screenOff, false);
  assert.equal(caps.pointer, false);
  assert.equal(caps.toastMessage, false);
  assert.equal(caps.lgHardwareSpecs, false);
});

test('Sony Bravia keeps soundOutput, directSoundControl & absoluteVolume while hiding picture, textInput, mediaCast & screenOff', () => {
  const caps = getTvFeatureCapabilities('sony');
  assert.equal(caps.absoluteVolume, true);
  assert.equal(caps.directSoundControl, true);
  assert.equal(caps.soundOutput, true);
  assert.equal(caps.youtubeDeepLink, true);

  assert.equal(caps.directPictureControl, false);
  assert.equal(caps.textInput, false);
  assert.equal(caps.mediaCast, false);
  assert.equal(caps.screenOff, false);
  assert.equal(caps.pointer, false);
  assert.equal(caps.lgHardwareSpecs, false);
});

test('Roku / TCL keeps textInput & youtubeDeepLink while hiding picture, sound, mediaCast, pointer & absoluteVolume', () => {
  for (const brand of ['roku', 'tcl']) {
    const caps = getTvFeatureCapabilities(brand);
    assert.equal(caps.textInput, true);
    assert.equal(caps.youtubeDeepLink, true);
    assert.equal(caps.directPictureControl, false);
    assert.equal(caps.directSoundControl, false);
    assert.equal(caps.soundOutput, false);
    assert.equal(caps.mediaCast, false);
    assert.equal(caps.pointer, false);
    assert.equal(caps.absoluteVolume, false);
    assert.equal(caps.screenOff, false);
  }
});

test('Android TV / Google TV / Fire TV / Mi TV keep picture, pointer, textInput & mediaCast while hiding soundOutput & screenOff', () => {
  for (const brand of ['androidtv', 'googletv', 'firetv', 'mitv']) {
    const caps = getTvFeatureCapabilities(brand);
    assert.equal(caps.directPictureControl, true);
    assert.equal(caps.pointer, true);
    assert.equal(caps.textInput, true);
    assert.equal(caps.mediaCast, true);
    assert.equal(caps.youtubeDeepLink, true);

    assert.equal(caps.directSoundControl, false);
    assert.equal(caps.soundOutput, false);
    assert.equal(caps.screenOff, false);
    assert.equal(caps.toastMessage, false);
    assert.equal(caps.absoluteVolume, false);
    assert.equal(caps.lgHardwareSpecs, false);
  }
});

test('Hisense VIDAA, Vizio SmartCast, and Philips JointSPACE hide unsupported features cleanly', () => {
  assert.equal(isFeatureSupportedForBrand('hisense', 'mediaCast'), false);
  assert.equal(isFeatureSupportedForBrand('hisense', 'youtubeDeepLink'), false);
  assert.equal(isFeatureSupportedForBrand('hisense', 'textInput'), false);
  assert.equal(isFeatureSupportedForBrand('hisense', 'absoluteVolume'), false);

  assert.equal(isFeatureSupportedForBrand('vizio', 'absoluteVolume'), true);
  assert.equal(isFeatureSupportedForBrand('vizio', 'directPictureControl'), true);
  assert.equal(isFeatureSupportedForBrand('vizio', 'directSoundControl'), true);
  assert.equal(isFeatureSupportedForBrand('vizio', 'soundOutput'), true);

  assert.equal(isFeatureSupportedForBrand('philips', 'absoluteVolume'), true);
  assert.equal(isFeatureSupportedForBrand('philips', 'directPictureControl'), false);
  assert.equal(isFeatureSupportedForBrand('philips', 'mediaCast'), false);
  assert.equal(isFeatureSupportedForBrand('philips', 'screenOff'), false);

  for (const brand of ['hisense', 'vizio', 'philips']) {
    const supported = getSupportedFeaturesForBrand(brand);
    assert.ok(supported.includes('power'));
    assert.ok(supported.includes('volume'));
    assert.ok(supported.includes('dpad'));
    assert.ok(supported.includes('trackpad'));
    assert.ok(supported.includes('appLaunch'));
    assert.ok(supported.includes('mediaPlayback'));
  }
});

test('pointer capability strictly matches universalPointer supportsNativeCursor across every TV brand', async () => {
  const { resolveBrandPointerProfile } = await import('./universalPointer.ts');
  const allBrands = [
    'lg',
    'samsung',
    'sony',
    'roku',
    'tcl',
    'androidtv',
    'googletv',
    'firetv',
    'mitv',
    'hisense',
    'vizio',
    'philips',
  ];
  for (const brand of allBrands) {
    const caps = getTvFeatureCapabilities(brand);
    const ptr = resolveBrandPointerProfile(brand, 'auto');
    assert.equal(caps.trackpad, caps.dpad, `${brand} trackpad should match dpad`);
    assert.equal(
      caps.pointer,
      ptr.supportsNativeCursor,
      `${brand} capability.pointer must match universalPointer.supportsNativeCursor`
    );
  }
});
