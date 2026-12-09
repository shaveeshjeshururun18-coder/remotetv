import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  createDefaultProtocolRegistry,
  normalizeActionToTvCommand,
  tvCommandToActionPayload,
  validateLanTargetIp,
  sanitizeTvUrl,
} from './index.ts';

test('default TvProtocolRegistry resolves all 10+ Smart TV brands through standardized adapters', () => {
  const registry = createDefaultProtocolRegistry();
  const adapters = registry.listAdapters();
  assert.equal(adapters.length, 8);

  const expectedMap: Record<string, string> = {
    lg: 'lg-webos-ssap',
    webos: 'lg-webos-ssap',
    samsung: 'samsung-tizen-ws',
    tizen: 'samsung-tizen-ws',
    sony: 'sony-bravia-ip',
    bravia: 'sony-bravia-ip',
    roku: 'roku-ecp-http',
    tcl: 'roku-ecp-http',
    androidtv: 'android-adb-tcp',
    googletv: 'android-adb-tcp',
    firetv: 'android-adb-tcp',
    mitv: 'android-adb-tcp',
    hisense: 'hisense-vidaa-mqtt',
    vizio: 'vizio-smartcast-rest',
    philips: 'philips-jointspace-rest',
  };

  for (const [brand, expectedAdapterId] of Object.entries(expectedMap)) {
    const adapter = registry.resolve(brand);
    assert.equal(adapter.id, expectedAdapterId, `Expected ${brand} -> ${expectedAdapterId}`);
    assert.equal(registry.hasBrand(brand), true);
  }
});

test('standardized TvCommand translates accurately across all manufacturer protocols', async () => {
  const registry = createDefaultProtocolRegistry();
  const target: TvDeviceTarget = { ip: '192.168.1.50' };

  const volUp: TvCommand = { type: 'volume', op: 'up' };
  const lgVol = registry.encodeCommand('lg', volUp, target);
  assert.equal(lgVol.endpoint, 'ssap://audio/volumeUp');

  const samVol = registry.encodeCommand('samsung', volUp, target);
  assert.equal(((samVol.body as Record<string, unknown>).params as Record<string, unknown>).DataOfCmd, 'KEY_VOLUP');

  const sonyVol = registry.encodeCommand('sony', volUp, target, { psk: '4321' });
  assert.equal(sonyVol.endpoint, 'http://192.168.1.50/sony/audio');
  assert.equal(sonyVol.headers?.['X-Auth-PSK'], '4321');
  assert.ok(String(sonyVol.body).includes('"+1"'));

  const rokuVol = registry.encodeCommand('roku', volUp, target);
  assert.equal(rokuVol.endpoint, 'http://192.168.1.50:8060/keypress/VolumeUp');

  const fireVol = registry.encodeCommand('firetv', volUp, target, { adbPort: 5555 });
  assert.equal(fireVol.shellCommand, 'input keyevent 24');
  assert.equal(fireVol.brand, 'firetv');

  const hisenseVol = registry.encodeCommand('hisense', volUp, target);
  assert.equal(hisenseVol.topic, '/remoteapp/tv/remote_service/ssjclick/actions/sendkey');
  assert.equal(hisenseVol.body, 'KEY_VOLUMEUP');

  const vizioSetVol = registry.encodeCommand('vizio', { type: 'volume', op: 'set', value: 42 }, target, { token: 'Z1234SC9A' });
  assert.equal(vizioSetVol.endpoint, 'https://192.168.1.50:7345/menu_native/dynamic/tv_settings/audio/volume');
  assert.equal(vizioSetVol.headers?.AUTH, 'Z1234SC9A');
  assert.ok(String(vizioSetVol.body).includes('"VALUE":42'));

  const philipsHome = registry.encodeCommand('philips', { type: 'key', key: 'HOME' }, target);
  assert.equal(philipsHome.endpoint, 'http://192.168.1.50:1925/6/input/key');
  assert.equal(philipsHome.body, '{"key":"Home"}');

  // Standardized sendCommand in safe dry-run mode returns unified ProtocolDispatchResult
  const res = await registry.sendCommand('vizio', { type: 'key', key: 'HOME' }, target, { liveLan: false });
  assert.equal(res.ok, true);
  assert.equal(res.adapterId, 'vizio-smartcast-rest');
  assert.equal(res.transport, 'https');
  assert.equal(res.liveAttempted, false);
  assert.ok(res.summary.includes('/key_command/'));

  // Vizio SmartCast direct Picture & Sound REST encoding
  const vizioAdapter = registry.resolve('vizio');
  assert.equal(vizioAdapter.capabilities.directPictureControl, true);
  assert.equal(vizioAdapter.capabilities.directSoundControl, true);

  const vizioPicMode = registry.encodeCommand('vizio', { type: 'picture', mode: 'calibrated_dark' }, target, { token: 'Z1234SC9A' });
  assert.equal(vizioPicMode.endpoint, 'https://192.168.1.50:7345/menu_native/dynamic/tv_settings/picture/picture_mode');
  assert.equal(vizioPicMode.method, 'PUT');
  assert.ok(String(vizioPicMode.body).includes('"Calibrated Dark"'));

  const vizioBacklight = registry.encodeCommand('vizio', { type: 'picture', key: 'backlight', value: 65 }, target, { token: 'Z1234SC9A' });
  assert.equal(vizioBacklight.endpoint, 'https://192.168.1.50:7345/menu_native/dynamic/tv_settings/picture/backlight');
  assert.ok(String(vizioBacklight.body).includes('"VALUE":65'));

  const vizioSoundEq = registry.encodeCommand('vizio', { type: 'sound', mode: 'movie' }, target, { token: 'Z1234SC9A' });
  assert.equal(vizioSoundEq.endpoint, 'https://192.168.1.50:7345/menu_native/dynamic/tv_settings/audio/eq');
  assert.ok(String(vizioSoundEq.body).includes('"Movie"'));

  const vizioSpeakers = registry.encodeCommand('vizio', { type: 'sound', output: 'external_arc' }, target, { token: 'Z1234SC9A' });
  assert.equal(vizioSpeakers.endpoint, 'https://192.168.1.50:7345/menu_native/dynamic/tv_settings/audio/speakers');
  assert.ok(String(vizioSpeakers.body).includes('"Off"'));
});

test('normalizeActionToTvCommand and tvCommandToActionPayload preserve round-trip semantics', () => {
  const ytCmd = normalizeActionToTvCommand({
    action: 'youtube_launch',
    query: 'https://youtu.be/dQw4w9WgXcQ',
  });
  assert.equal(ytCmd.type, 'youtube');
  assert.equal(ytCmd.videoId, 'dQw4w9WgXcQ');

  const ytAction = tvCommandToActionPayload(ytCmd);
  assert.equal(ytAction.action, 'youtube_launch');
  assert.ok(String(ytAction.query).includes('dQw4w9WgXcQ'));

  const picCmd = normalizeActionToTvCommand({ action: 'picture_mode', mode: 'game' });
  assert.deepEqual(picCmd, { type: 'picture', mode: 'game' });
  assert.deepEqual(tvCommandToActionPayload(picCmd), { action: 'picture_mode', mode: 'game' });

  const soundOut = normalizeActionToTvCommand({ action: 'sound_output', output: 'external_arc' });
  assert.deepEqual(soundOut, { type: 'sound', output: 'external_arc' });
  assert.deepEqual(tvCommandToActionPayload(soundOut), { action: 'sound_output', output: 'external_arc' });
});

test('security validators restrict live LAN dispatch to private RFC1918 IPv4 and sanitize unsafe payloads', async () => {
  assert.equal(validateLanTargetIp('192.168.1.50').ok, true);
  assert.equal(validateLanTargetIp('10.0.0.15').ok, true);
  assert.equal(validateLanTargetIp('172.16.4.2').ok, true);

  assert.equal(validateLanTargetIp('127.0.0.1').ok, false);
  assert.equal(validateLanTargetIp('169.254.169.254').ok, false);
  assert.equal(validateLanTargetIp('8.8.8.8').ok, false);
  assert.equal(validateLanTargetIp('localhost').ok, false);

  assert.equal(sanitizeTvUrl('https://example.com/video'), 'https://example.com/video');
  assert.equal(sanitizeTvUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeTvUrl('data:text/html,<h1>hi</h1>'), null);

  const registry = createDefaultProtocolRegistry();
  // Live LAN send against cloud metadata IP must be blocked before any network call
  const blockedSony = await registry.sendCommand(
    'sony',
    { type: 'key', key: 'HOME' },
    { ip: '169.254.169.254' },
    { liveLan: true }
  );
  assert.equal(blockedSony.ok, false);
  assert.equal(blockedSony.liveAttempted, false);
  assert.ok(blockedSony.liveError?.includes('private LAN'));

  // ADB shell input sanitization strips shell injection characters
  const adbText = registry.encodeCommand(
    'androidtv',
    { type: 'text', op: 'insert', text: 'hello; rm -rf / && `id`' },
    { ip: '192.168.1.70' }
  );
  assert.equal(adbText.shellCommand?.includes(';'), false);
  assert.equal(adbText.shellCommand?.includes('`'), false);
  assert.equal(adbText.shellCommand?.includes('&'), false);
});

test('TvProtocolRegistry supports dynamic runtime registration of new third-party TV manufacturers', async () => {
  const registry = createDefaultProtocolRegistry();

  const panasonicAdapter: TvProtocolAdapter = {
    id: 'panasonic-viera-soap',
    name: 'Panasonic VIERA SOAP',
    protocol: 'VIERA HTTP :55000',
    transport: 'http',
    defaultPort: 55000,
    authMode: 'none',
    supportedBrands: ['panasonic', 'viera'],
    description: 'Panasonic VIERA Network Remote Control SOAP endpoint.',
    capabilities: {
      power: true,
      volume: true,
      absoluteVolume: false,
      dpad: true,
      textInput: false,
      appLaunch: false,
      youtubeDeepLink: false,
      directPictureControl: false,
      directSoundControl: false,
      mediaPlayback: true,
      urlLaunch: false,
    },
    supports(brand: string) {
      return brand === 'panasonic' || brand === 'viera';
    },
    encode(command: TvCommand, target: TvDeviceTarget): EncodedProtocolFrame {
      const code = command.type === 'volume' && command.op === 'up' ? 'NRC_VOLUP-ONOFF' : 'NRC_ENTER-ONOFF';
      return {
        adapterId: this.id,
        brand: 'panasonic',
        protocol: this.protocol,
        transport: this.transport,
        method: 'POST',
        endpoint: `http://${target.ip}:55000/nrc/control_0`,
        port: 55000,
        body: code,
        summary: `POST http://${target.ip}:55000/nrc/control_0 (${code})`,
        supported: true,
      };
    },
    async send(command: TvCommand, target: TvDeviceTarget): Promise<ProtocolDispatchResult> {
      const frame = this.encode(command, target);
      return {
        ok: true,
        adapterId: this.id,
        brand: 'panasonic',
        protocol: this.protocol,
        transport: this.transport,
        summary: frame.summary,
        frame,
        liveAttempted: false,
        liveDelivered: false,
      };
    },
  };

  assert.equal(registry.hasBrand('panasonic'), false);
  registry.register(panasonicAdapter);
  assert.equal(registry.hasBrand('panasonic'), true);

  const res = await registry.sendCommand('panasonic', { type: 'volume', op: 'up' }, { ip: '192.168.1.91' });
  assert.equal(res.ok, true);
  assert.equal(res.adapterId, 'panasonic-viera-soap');
  assert.equal(res.frame.body, 'NRC_VOLUP-ONOFF');

  assert.equal(registry.unregister('panasonic-viera-soap'), true);
  assert.equal(registry.hasBrand('panasonic'), false);
});
