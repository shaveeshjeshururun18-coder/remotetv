import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdbAvCommand,
  buildHisenseAvKey,
  buildRokuAvPath,
  buildSamsungAvKey,
  buildSonyAvRequest,
  resolveBrandAvProfile,
} from './universalAvControl.ts';

test('resolveBrandAvProfile accurately classifies Picture & Sound capabilities across all TV brands', () => {
  const lg = resolveBrandAvProfile('lg');
  assert.equal(lg.pictureCapability, 'direct-api');
  assert.equal(lg.supportsDirectSliders, true);
  assert.equal(lg.supportedSliders.length, 5);
  assert.equal(lg.supportsDirectSoundOutput, true);
  assert.equal(lg.supportsScreenOff, true);

  const vizio = resolveBrandAvProfile('vizio');
  assert.equal(vizio.pictureCapability, 'direct-api');
  assert.equal(vizio.soundCapability, 'direct-api');
  assert.equal(vizio.supportsDirectSliders, true);
  assert.equal(vizio.supportsDirectSoundOutput, true);
  assert.equal(vizio.supportsScreenOff, false);
  assert.ok(vizio.pictureModes.includes('Calibrated Dark'));
  assert.ok(vizio.soundModes.includes('Night'));

  const sony = resolveBrandAvProfile('sony');
  assert.equal(sony.soundCapability, 'direct-api');
  assert.equal(sony.supportsDirectSoundOutput, true);
  assert.equal(sony.pictureCapability, 'hybrid-api');
  assert.equal(sony.supportedSliders.length, 0);

  const samsung = resolveBrandAvProfile('samsung');
  assert.equal(samsung.pictureCapability, 'menu-trigger');
  assert.equal(samsung.pictureSubLabel, 'Samsung P.Mode');

  const philips = resolveBrandAvProfile('philips');
  assert.equal(philips.pictureSubLabel, 'PictureStyle Key');
  assert.equal(philips.soundSubLabel, 'SoundStyle Key');

  const roku = resolveBrandAvProfile('roku');
  assert.equal(roku.pictureSubLabel, 'Roku * Menu');

  const tcl = resolveBrandAvProfile('tcl');
  assert.equal(tcl.brandDisplay, 'TCL Roku');
  assert.equal(tcl.pictureSubLabel, 'Roku * Menu');

  const android = resolveBrandAvProfile('androidtv');
  assert.equal(android.supportsDirectSliders, true);
  assert.deepEqual(android.supportedSliders, ['backlight']);
  assert.equal(android.pictureSubLabel, 'ADB Display');

  const hisense = resolveBrandAvProfile('hisense');
  assert.equal(hisense.soundSubLabel, 'VIDAA Sound');
});

test('per-brand AV protocol builders produce real Sony, ADB, Samsung, Hisense, and Roku commands', () => {
  // Sony audio output -> /sony/audio JSON-RPC
  const sonyArc = buildSonyAvRequest('192.168.1.52', '1234', { action: 'sound_output', output: 'external_arc' });
  assert.ok(sonyArc);
  assert.equal(sonyArc.url, 'http://192.168.1.52/sony/audio');
  assert.match(sonyArc.body, /"outputTerminal"/);
  assert.match(sonyArc.body, /"audioSystem"/);

  // Sony picture mode -> IRCC PictureMode SOAP
  const sonyPic = buildSonyAvRequest('192.168.1.52', '1234', { action: 'picture_mode', mode: 'cinema' });
  assert.ok(sonyPic);
  assert.equal(sonyPic.url, 'http://192.168.1.52/sony/IRCC');
  assert.match(sonyPic.body, /AAAAAQAAAAEAAABkAw==/);

  // Android / Fire / Mi TV ADB brightness & display/sound intents
  assert.equal(
    buildAdbAvCommand({ action: 'picture_setting', key: 'backlight', value: 50 }),
    'settings put system screen_brightness 128'
  );
  assert.equal(buildAdbAvCommand({ action: 'picture_mode' }), 'am start -a android.settings.DISPLAY_SETTINGS');
  assert.equal(buildAdbAvCommand({ action: 'sound_output' }), 'am start -a android.settings.SOUND_SETTINGS');

  // Samsung, Hisense, Roku AV commands
  assert.equal(buildSamsungAvKey({ action: 'picture_mode' }), 'KEY_PMODE');
  assert.equal(buildSamsungAvKey({ action: 'sound_mode' }), 'KEY_SMODE');
  assert.equal(buildSamsungAvKey({ action: 'sound_output' }), 'KEY_TOOLS');

  assert.equal(buildHisenseAvKey({ action: 'picture_mode' }), 'KEY_PICTURE');
  assert.equal(buildHisenseAvKey({ action: 'sound_mode' }), 'KEY_SOUND');

  assert.equal(buildRokuAvPath({ action: 'picture_mode' }), '/keypress/Info');
  assert.equal(buildRokuAvPath({ action: 'sound_output' }), '/keypress/Info');
});
