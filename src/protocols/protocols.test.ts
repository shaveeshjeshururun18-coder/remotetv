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

test('LG webOS adapter handles mute toggle and play_pause truthfully across known and unknown states', async () => {
  const registry = createDefaultProtocolRegistry();
  const target: TvDeviceTarget = { ip: '192.168.1.2' };

  // Known muted=true -> mute toggle sends setMute { mute: false }
  const unmute = await registry.sendCommand('lg', { type: 'mute', state: 'toggle' }, target, {
    currentState: { muted: true },
  });
  assert.equal(unmute.ok, true);
  assert.equal(unmute.status, 'encoded');
  assert.equal(unmute.frame.endpoint, 'ssap://audio/setMute');
  assert.deepEqual((unmute.frame.body as { payload: unknown }).payload, { mute: false });

  // Known muted=false -> mute toggle sends setMute { mute: true }
  const mute = await registry.sendCommand('lg', { type: 'mute', state: 'toggle' }, target, {
    currentState: { muted: false },
  });
  assert.equal(mute.frame.endpoint, 'ssap://audio/setMute');
  assert.deepEqual((mute.frame.body as { payload: unknown }).payload, { mute: true });

  // Unknown mute state -> falls back to pointer hardware MUTE button (not always mute:true!)
  const unknownMute = await registry.sendCommand('lg', { type: 'mute', state: 'toggle' }, target);
  assert.equal(unknownMute.frame.endpoint, 'ssap://com.webos.service.networkinput/button');
  assert.deepEqual((unknownMute.frame.body as { payload: unknown }).payload, { type: 'button', name: 'MUTE' });

  // Known playing=true -> play_pause sends ssap://media.controls/pause
  const pauseCmd = await registry.sendCommand('lg', { type: 'media', op: 'play_pause' }, target, {
    currentState: { playing: true },
  });
  assert.equal(pauseCmd.frame.endpoint, 'ssap://media.controls/pause');

  // Known playing=false -> play_pause sends ssap://media.controls/play
  const playCmd = await registry.sendCommand('lg', { type: 'media', op: 'play_pause' }, target, {
    currentState: { playing: false },
  });
  assert.equal(playCmd.frame.endpoint, 'ssap://media.controls/play');
});

test('Samsung Tizen adapter rejects unsupported absolute volume set and encodes full multi-digit channel sequences', async () => {
  const registry = createDefaultProtocolRegistry();
  const target: TvDeviceTarget = { ip: '192.168.1.31' };

  // Absolute volume set must return explicit unsupported instead of KEY_VOLUP
  const volSet = await registry.sendCommand('samsung', { type: 'volume', op: 'set', value: 45 }, target);
  assert.equal(volSet.ok, false);
  assert.equal(volSet.status, 'unsupported');
  assert.equal(volSet.frame.supported, false);
  assert.ok(volSet.frame.fallbackNote?.includes('absolute volume'));

  // Multi-digit channel dial encodes all digits + KEY_ENTER in frames sequence
  const chDial = await registry.sendCommand('samsung', { type: 'channel', op: 'dial', number: '123' }, target);
  assert.equal(chDial.ok, true);
  assert.equal(chDial.status, 'encoded');
  assert.equal(chDial.frame.frames?.length, 4);
  const seq = chDial.frame.frames?.map(
    (f) => ((f.body as { params: { DataOfCmd: string } }).params.DataOfCmd)
  );
  assert.deepEqual(seq, ['KEY_1', 'KEY_2', 'KEY_3', 'KEY_ENTER']);

  // Empty channel dial rejected cleanly
  const badCh = await registry.sendCommand('samsung', { type: 'channel', op: 'dial', number: 'abc' }, target);
  assert.equal(badCh.ok, false);
  assert.equal(badCh.status, 'unsupported');
});

test('Roku ECP adapter encodes multi-character text sequences, rejects unsupported ops, and reports live HTTP errors truthfully', async () => {
  const registry = createDefaultProtocolRegistry();
  const target: TvDeviceTarget = { ip: '192.168.1.44' };

  // Multi-character text input encodes every character into Lit_ frames
  const textFrame = registry.encodeCommand('roku', { type: 'text', op: 'insert', text: 'Hi 4!' }, target);
  assert.equal(textFrame.supported, true);
  assert.equal(textFrame.frames?.length, 5);
  assert.deepEqual(
    textFrame.frames?.map((f) => new URL(f.endpoint).pathname),
    ['/keypress/Lit_H', '/keypress/Lit_i', '/keypress/Lit_%20', '/keypress/Lit_4', '/keypress/Lit_!']
  );

  // Unsupported ops on Roku return explicit unsupported status
  const volSet = await registry.sendCommand('roku', { type: 'volume', op: 'set', value: 50 }, target);
  assert.equal(volSet.ok, false);
  assert.equal(volSet.status, 'unsupported');

  const openUrl = await registry.sendCommand('roku', { type: 'open_url', url: 'https://example.com' }, target);
  assert.equal(openUrl.ok, false);
  assert.equal(openUrl.status, 'unsupported');

  // Mock fetch to verify multi-char live delivery and truthful 403 / timeout handling
  const origFetch = globalThis.fetch;
  try {
    const calledUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calledUrls.push(String(input));
      return new Response('', { status: 200 });
    }) as typeof fetch;

    const okText = await registry.sendCommand('roku', { type: 'text', op: 'insert', text: 'OK!' }, target, {
      liveLan: true,
    });
    assert.equal(okText.ok, true);
    assert.equal(okText.status, 'acknowledged');
    assert.equal(okText.liveDelivered, true);
    assert.deepEqual(calledUrls, [
      'http://192.168.1.44:8060/keypress/Lit_O',
      'http://192.168.1.44:8060/keypress/Lit_K',
      'http://192.168.1.44:8060/keypress/Lit_!',
    ]);

    // Roku OS 14.1+ HTTP 403 Forbidden must return ok:false (never ok:true!)
    globalThis.fetch = (async () => new Response('Forbidden', { status: 403 })) as typeof fetch;
    const forbidden = await registry.sendCommand('roku', { type: 'key', key: 'HOME' }, target, { liveLan: true });
    assert.equal(forbidden.ok, false);
    assert.equal(forbidden.status, 'unsupported');
    assert.equal(forbidden.liveDelivered, false);
    assert.ok(forbidden.liveError?.includes('403'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
