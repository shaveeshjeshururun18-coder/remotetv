import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultProtocolRegistry } from './registry.ts';

/**
 * Anonymized Real-TV Protocol Compatibility Fixture Suite.
 * Verifies wire frames, headers, multi-step sequences, state-aware command mapping,
 * and firmware error handling across all 8 Smart TV protocol adapters.
 */

const registry = createDefaultProtocolRegistry();

test('LG webOS SSAP fixture: state-aware mute toggle, play/pause toggle, volume set, and app launch', () => {
  const muteOn = registry.encodeCommand(
    'lg',
    { type: 'mute', state: 'toggle' },
    { ip: '192.168.1.20', port: 3001, currentState: { muted: false } }
  );
  assert.equal(muteOn.supported, true);
  assert.equal((muteOn.body as { uri?: string })?.uri, 'ssap://audio/setMute');
  assert.deepEqual((muteOn.body as { payload?: { mute?: boolean } })?.payload, { mute: true });

  const muteOff = registry.encodeCommand(
    'lg',
    { type: 'mute', state: 'toggle' },
    { ip: '192.168.1.20', port: 3001, currentState: { muted: true } }
  );
  assert.deepEqual((muteOff.body as { payload?: { mute?: boolean } })?.payload, { mute: false });

  const pauseCmd = registry.encodeCommand(
    'lg',
    { type: 'media', op: 'play_pause' },
    { ip: '192.168.1.20', port: 3001, currentState: { playing: true } }
  );
  assert.equal((pauseCmd.body as { uri?: string })?.uri, 'ssap://media.controls/pause');

  const playCmd = registry.encodeCommand(
    'lg',
    { type: 'media', op: 'play_pause' },
    { ip: '192.168.1.20', port: 3001, currentState: { playing: false } }
  );
  assert.equal((playCmd.body as { uri?: string })?.uri, 'ssap://media.controls/play');

  const volSet = registry.encodeCommand('lg', { type: 'volume', op: 'set', value: 35 }, { ip: '192.168.1.20', port: 3001 });
  assert.equal((volSet.body as { uri?: string })?.uri, 'ssap://audio/setVolume');
  assert.deepEqual((volSet.body as { payload?: { volume?: number } })?.payload, { volume: 35 });

  const appLaunch = registry.encodeCommand('lg', { type: 'app', op: 'launch', appId: 'netflix' }, { ip: '192.168.1.20', port: 3001 });
  assert.equal((appLaunch.body as { uri?: string })?.uri, 'ssap://system.launcher/launch');
});

test('Samsung Tizen WS fixture: multi-digit channel sequence and explicit unsupported absolute volume', () => {
  const target = { ip: '192.168.1.31', port: 8002 };

  const absVol = registry.encodeCommand('samsung', { type: 'volume', op: 'set', value: 42 }, target);
  assert.equal(absVol.supported, false, 'Samsung Tizen WS must honestly report volume set unsupported');
  assert.ok(absVol.fallbackNote && absVol.fallbackNote.length > 0);

  const channel402 = registry.encodeCommand('samsung', { type: 'channel', op: 'dial', number: '402' }, target);
  assert.equal(channel402.supported, true);
  assert.equal(channel402.frames?.length, 4, 'Channel 402 should emit 3 digit keys + KEY_ENTER');
  const keys = (channel402.frames || []).map(
    (s) => (s.body as { params?: { DataOfCmd?: string } })?.params?.DataOfCmd
  );
  assert.deepEqual(keys, ['KEY_4', 'KEY_0', 'KEY_2', 'KEY_ENTER']);
});

test('Roku ECP fixture: multi-character UTF-8 text sequence and Roku OS 14.1+ HTTP 403 surface', async () => {
  const target = { ip: '192.168.1.44', port: 8060 };

  const textFrame = registry.encodeCommand('roku', { type: 'text', op: 'insert', text: 'Go 1' }, target);
  assert.equal(textFrame.supported, true);
  assert.equal(textFrame.frames?.length, 4);
  assert.deepEqual(
    (textFrame.frames || []).map((s) => s.endpoint),
    [
      'http://192.168.1.44:8060/keypress/Lit_G',
      'http://192.168.1.44:8060/keypress/Lit_o',
      'http://192.168.1.44:8060/keypress/Lit_%20',
      'http://192.168.1.44:8060/keypress/Lit_1',
    ]
  );

  // Simulated Roku OS 14.1+ firmware rejecting ECP with 403 Forbidden when mobile control is disabled
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('ECP disabled on Roku OS 14.1', { status: 403 })) as typeof fetch;
  try {
    const dispatch = await registry.sendCommand(
      'roku',
      { type: 'key', key: 'HOME' },
      target,
      { liveLan: true, timeoutMs: 800 }
    );
    assert.equal(dispatch.ok, false);
    assert.equal(dispatch.liveDelivered, false);
    assert.match(dispatch.liveError || '', /403/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Sony Bravia IRCC/JSON-RPC fixture: X-Auth-PSK header, SOAP IRCC envelope, and live HTTP 200 acknowledgement', async () => {
  const target = { ip: '192.168.1.52', port: 80 };
  const creds = { psk: '0000' };

  const ircc = registry.encodeCommand('sony', { type: 'key', key: 'HOME' }, target, creds);
  assert.equal(ircc.supported, true);
  assert.equal(ircc.method, 'POST');
  assert.equal(ircc.endpoint, 'http://192.168.1.52/sony/IRCC');
  assert.equal(ircc.headers?.['X-Auth-PSK'], '0000');
  assert.match(String(ircc.body || ''), /X_SendIRCC/);

  const volSet = registry.encodeCommand('sony', { type: 'volume', op: 'set', value: 28 }, target, creds);
  assert.equal(volSet.endpoint, 'http://192.168.1.52/sony/audio');
  const parsedVolBody = typeof volSet.body === 'string' ? JSON.parse(volSet.body) : volSet.body;
  assert.equal((parsedVolBody as { method?: string })?.method, 'setAudioVolume');

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ id: 1, result: [0] }), { status: 200 })) as typeof fetch;
  try {
    const live = await registry.sendCommand('sony', { type: 'volume', op: 'set', value: 28 }, target, {
      liveLan: true,
      credentials: creds,
      timeoutMs: 800,
    });
    assert.equal(live.ok, true);
    assert.equal(live.liveDelivered, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Android TV / Fire TV / Mi TV ADB fixture: keyevent shell commands', () => {
  const target = { ip: '192.168.1.60', port: 5555 };

  const home = registry.encodeCommand('androidtv', { type: 'key', key: 'HOME' }, target);
  assert.equal(home.supported, true);
  assert.match(String(home.shellCommand || home.body || ''), /input keyevent 3/);

  const fireBack = registry.encodeCommand('firetv', { type: 'key', key: 'BACK' }, target);
  assert.equal(fireBack.supported, true);
  assert.match(String(fireBack.shellCommand || fireBack.body || ''), /input keyevent 4/);
});

test('Hisense VIDAA MQTT fixture: RemoteNow topic and key payload', () => {
  const target = { ip: '192.168.1.71', port: 36669 };
  const frame = registry.encodeCommand('hisense', { type: 'key', key: 'VOLUMEUP' }, target);
  assert.equal(frame.supported, true);
  assert.equal(frame.transport, 'mqtt');
  assert.ok(frame.topic && frame.topic.includes('/remoteapp/tv/remote_service/'));
});

test('Vizio SmartCast REST fixture: HTTPS :7345 endpoint and AUTH pairing token header', () => {
  const target = { ip: '192.168.1.82', port: 7345 };
  const frame = registry.encodeCommand('vizio', { type: 'key', key: 'MUTE' }, target, {
    token: 'Z123456789',
  });
  assert.equal(frame.supported, true);
  assert.equal(frame.method, 'PUT');
  assert.match(frame.endpoint, /^https:\/\/192\.168\.1\.82:7345\/key_command/);
  assert.equal(frame.headers?.AUTH, 'Z123456789');
});

test('Philips JointSPACE REST fixture: v6 input/key and audio/volume endpoints', () => {
  const target = { ip: '192.168.1.93', port: 1925 };
  const keyFrame = registry.encodeCommand('philips', { type: 'key', key: 'HOME' }, target);
  assert.equal(keyFrame.supported, true);
  assert.equal(keyFrame.method, 'POST');
  assert.match(keyFrame.endpoint, /\/6\/input\/key$/);

  const volFrame = registry.encodeCommand('philips', { type: 'volume', op: 'set', value: 22 }, target);
  assert.equal(volFrame.supported, true);
  assert.match(volFrame.endpoint, /\/6\/audio\/volume$/);
});
