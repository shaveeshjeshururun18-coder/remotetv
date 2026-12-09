import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {
  UniversalTvBridge,
  buildSonyRequest,
  buildAdbShellCommand,
  encodeAdbPacket,
  buildHisensePayload,
  inspectTvHandshake,
  resolveTvConnectionStatus,
  evaluateHeartbeatResult,
  probeTcpHeartbeat,
  createPairingLogEntry,
  formatPairingLogLine,
  computeSignalStrength,
  sortInventoryDevices,
  SONY_IRCC_CODES,
} from './universalBridge';
import { VirtualLgTvController } from './tvState';

test('buildSonyRequest produces valid Sony JSON-RPC and IRCC SOAP envelopes with X-Auth-PSK', () => {
  const vol = buildSonyRequest('192.168.1.52', '1234', { action: 'vol_up' });
  assert.equal(vol.url, 'http://192.168.1.52/sony/audio');
  assert.equal(vol.headers['X-Auth-PSK'], '1234');
  assert.ok(vol.body.includes('"setAudioVolume"'));
  assert.ok(vol.body.includes('"+1"'));

  const home = buildSonyRequest('192.168.1.52', '1234', { action: 'key', key: 'HOME' });
  assert.equal(home.url, 'http://192.168.1.52/sony/IRCC');
  assert.ok(home.body.includes(SONY_IRCC_CODES.HOME));
  assert.equal(home.headers.SOAPACTION, '"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC"');
});

test('buildAdbShellCommand maps keys, YouTube deep-links, apps, and typing for Android/Fire/Mi TV', () => {
  assert.equal(buildAdbShellCommand({ action: 'vol_up' }), 'input keyevent 24');
  assert.equal(buildAdbShellCommand({ action: 'key', key: 'HOME' }), 'input keyevent 3');
  assert.equal(buildAdbShellCommand({ action: 'key', key: '5' }), 'input keyevent 12');
  assert.equal(
    buildAdbShellCommand({ action: 'youtube_launch', query: 'https://youtu.be/dQw4w9WgXcQ' }),
    'am start -a android.intent.action.VIEW -d "https://www.youtube.com/watch?v=dQw4w9WgXcQ"'
  );
  assert.equal(
    buildAdbShellCommand({ action: 'type_text', text: 'lofi beats' }),
    'input text "lofi%sbeats"'
  );
});

test('encodeAdbPacket produces a compliant 24-byte header with checksum and inverted magic', () => {
  const pkt = encodeAdbPacket('CNXN', 0x01000000, 4096, 'host::ssj-click\0');
  assert.equal(pkt.subarray(0, 4).toString('ascii'), 'CNXN');
  const cmdNum = pkt.readUInt32LE(0);
  const magic = pkt.readUInt32LE(20);
  assert.equal((cmdNum ^ magic) >>> 0, 0xffffffff);
  assert.equal(pkt.readUInt32LE(12), 'host::ssj-click\0'.length);
});

test('buildHisensePayload creates VIDAA RemoteNow MQTT key & PIN auth topics', () => {
  const pin = buildHisensePayload('ssjclick', { action: 'pair_pin' }, '4821');
  assert.equal(pin.port, 36669);
  assert.equal(pin.topic, '/remoteapp/tv/ui_service/ssjclick/actions/authenticationcode');
  assert.equal(pin.payload, '{"authNum":"4821"}');

  const up = buildHisensePayload('ssjclick', { action: 'vol_up' });
  assert.equal(up.topic, '/remoteapp/tv/remote_service/ssjclick/actions/sendkey');
  assert.equal(up.payload, 'KEY_VOLUMEUP');
});

test('UniversalTvBridge pairs Sony PSK, Hisense PIN, and Fire TV ADB cleanly', async () => {
  const bridge = new UniversalTvBridge({ liveLanEnabled: false });

  const badSony = await bridge.pairTv({ ip: '192.168.1.52', brand: 'sony', psk: '' });
  assert.equal(badSony.ok, false);

  const okSony = await bridge.pairTv({ ip: '192.168.1.52', brand: 'sony', psk: '9876' });
  assert.equal(okSony.ok, true);
  assert.equal(bridge.getStatus('192.168.1.52', 'sony').paired, true);

  const badHisense = await bridge.pairTv({ ip: '192.168.1.60', brand: 'hisense', pin: '12' });
  assert.equal(badHisense.ok, false);

  const okHisense = await bridge.pairTv({ ip: '192.168.1.60', brand: 'hisense', pin: '4321' });
  assert.equal(okHisense.ok, true);

  const okFire = await bridge.pairTv({ ip: '192.168.1.70', brand: 'firetv', adbPort: 5555 });
  assert.equal(okFire.ok, true);

  const disp = await bridge.dispatchAction('192.168.1.70', 'firetv', { action: 'vol_up' });
  assert.equal(disp.ok, true);
  assert.ok(disp.summary.includes('ADB 192.168.1.70:5555 → input keyevent 24'));
});

test('inspectTvHandshake detects encrypted handshakes vs direct LAN TVs and initiates local bridge flow', async () => {
  const fire = inspectTvHandshake('firetv');
  assert.equal(fire.requiresEncryptedHandshake, true);
  assert.equal(fire.requiresLocalBridge, true);
  assert.equal(fire.handshakeType, 'encrypted_tls_adb');

  const android = inspectTvHandshake('androidtv');
  assert.equal(android.requiresEncryptedHandshake, true);
  assert.equal(android.defaultPort, 5555);

  const sony = inspectTvHandshake('sony');
  assert.equal(sony.requiresEncryptedHandshake, true);
  assert.equal(sony.handshakeType, 'psk_http');

  const hisense = inspectTvHandshake('hisense');
  assert.equal(hisense.requiresEncryptedHandshake, true);
  assert.equal(hisense.handshakeType, 'encrypted_mqtt_pin');

  const lg = inspectTvHandshake('lg');
  assert.equal(lg.requiresEncryptedHandshake, false);
  assert.equal(lg.handshakeType, 'lan_prompt');

  const roku = inspectTvHandshake('roku');
  assert.equal(roku.requiresEncryptedHandshake, false);
  assert.equal(roku.handshakeType, 'direct_open');

  const bridge = new UniversalTvBridge({ liveLanEnabled: false });
  const tv = new VirtualLgTvController();
  const invBefore = bridge.getInventory(tv.listTvs().tvs);
  assert.equal(invBefore.summary.encrypted_count, 1);
  assert.equal(invBefore.summary.unpaired_encrypted_count, 1);

  const init = await bridge.initiateHandshake({ ip: '192.168.1.70', brand: 'firetv', adbPort: 5555 });
  assert.equal(init.ok, true);
  assert.equal(init.session?.handshakeType, 'encrypted_tls_adb');
  assert.ok(init.session?.wirePreview.includes('ADB CNXN'));
});

test('resolveTvConnectionStatus and UniversalTvBridge track Scanning, Pairing, Connected, and Disconnected transitions', async () => {
  assert.deepEqual(resolveTvConnectionStatus({ isScanning: true, paired: true }), {
    status: 'scanning',
    label: 'Scanning',
  });
  assert.deepEqual(resolveTvConnectionStatus({ isPairing: true, paired: false }), {
    status: 'pairing',
    label: 'Pairing',
  });
  assert.deepEqual(resolveTvConnectionStatus({ hasActiveHandshake: true, paired: false }), {
    status: 'pairing',
    label: 'Pairing',
  });
  assert.deepEqual(resolveTvConnectionStatus({ paired: true, active: true }), {
    status: 'connected',
    label: 'Connected',
  });
  assert.deepEqual(resolveTvConnectionStatus({ paired: false, active: false }), {
    status: 'disconnected',
    label: 'Disconnected',
  });
  assert.deepEqual(resolveTvConnectionStatus({ paired: true, active: false, reachable: false }), {
    status: 'disconnected',
    label: 'Disconnected',
  });

  const bridge = new UniversalTvBridge({ liveLanEnabled: false });
  const tv = new VirtualLgTvController();

  // Default Sony Bravia (192.168.1.52) starts Disconnected while active LG (192.168.1.2) is Connected
  const inv0 = bridge.getInventory(tv.listTvs().tvs);
  const lg0 = inv0.devices.find((d) => d.ip === '192.168.1.2');
  const sony0 = inv0.devices.find((d) => d.ip === '192.168.1.52');
  assert.equal(lg0?.connection_status, 'connected');
  assert.equal(sony0?.connection_status, 'disconnected');
  assert.equal(inv0.summary.connected_count, 4);
  assert.equal(inv0.summary.disconnected_count, 1);

  // Initiating handshake moves Sony Bravia to Pairing
  await bridge.initiateHandshake({ ip: '192.168.1.52', brand: 'sony' });
  const inv1 = bridge.getInventory(tv.listTvs().tvs);
  const sony1 = inv1.devices.find((d) => d.ip === '192.168.1.52');
  assert.equal(sony1?.connection_status, 'pairing');
  assert.equal(sony1?.connection_status_label, 'Pairing');
  assert.equal(inv1.summary.pairing_count, 1);

  // Completing pairing moves Sony Bravia to Connected
  await bridge.pairTv({ ip: '192.168.1.52', brand: 'sony', psk: '4321' });
  tv.setTvPaired('192.168.1.52', true, 'sony');
  const inv2 = bridge.getInventory(tv.listTvs().tvs);
  const sony2 = inv2.devices.find((d) => d.ip === '192.168.1.52');
  assert.equal(sony2?.connection_status, 'connected');
  assert.equal(sony2?.connection_status_label, 'Connected');

  // Disconnecting moves Sony Bravia back to Disconnected
  bridge.disconnectTv('192.168.1.52');
  tv.setTvPaired('192.168.1.52', false, 'sony');
  const inv3 = bridge.getInventory(tv.listTvs().tvs);
  const sony3 = inv3.devices.find((d) => d.ip === '192.168.1.52');
  assert.equal(sony3?.connection_status, 'disconnected');
  assert.equal(sony3?.connection_status_label, 'Disconnected');
});

test('evaluateHeartbeatResult, probeTcpHeartbeat, and UniversalTvBridge.runHeartbeat detect offline TVs and recovery', async () => {
  // Pure evaluator: tolerates 1 transient failure (maxFailures=2), marks offline on 2nd failure, recovers on success
  const ok1 = evaluateHeartbeatResult(null, { ip: '192.168.1.2', ok: true, rttMs: 12, probePort: 3000, mode: 'live_tcp' }, 2);
  assert.equal(ok1.online, true);
  assert.equal(ok1.consecutiveFailures, 0);
  assert.equal(ok1.rttMs, 12);

  const fail1 = evaluateHeartbeatResult(ok1, { ip: '192.168.1.2', ok: false, rttMs: null, probePort: 3000, mode: 'live_tcp' }, 2);
  assert.equal(fail1.online, true);
  assert.equal(fail1.consecutiveFailures, 1);

  const fail2 = evaluateHeartbeatResult(fail1, { ip: '192.168.1.2', ok: false, rttMs: null, probePort: 3000, mode: 'live_tcp' }, 2);
  assert.equal(fail2.online, false);
  assert.equal(fail2.consecutiveFailures, 2);

  const recovered = evaluateHeartbeatResult(fail2, { ip: '192.168.1.2', ok: true, rttMs: 9, probePort: 3000, mode: 'live_tcp' }, 2);
  assert.equal(recovered.online, true);
  assert.equal(recovered.consecutiveFailures, 0);
  assert.equal(recovered.rttMs, 9);

  // Real TCP heartbeat probe against an ephemeral localhost listener
  const srv = net.createServer((socket) => socket.end());
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  assert.ok(addr && typeof addr === 'object');
  const openPort = addr.port;

  const liveOk = await probeTcpHeartbeat('127.0.0.1', openPort, 500);
  assert.equal(liveOk.ok, true);
  assert.equal(liveOk.mode, 'live_tcp');
  assert.ok(typeof liveOk.rttMs === 'number' && liveOk.rttMs >= 1);

  await new Promise<void>((resolve) => srv.close(() => resolve()));
  const liveFail = await probeTcpHeartbeat('127.0.0.1', openPort, 250);
  assert.equal(liveFail.ok, false);
  assert.equal(liveFail.rttMs, null);

  // Bridge runHeartbeat transitions a connected TV to Disconnected when offline, and back to Connected when online
  const bridge = new UniversalTvBridge({ liveLanEnabled: false });
  const tv = new VirtualLgTvController();

  const hb1 = await bridge.runHeartbeat(tv.listTvs().tvs);
  assert.equal(hb1.ok, true);
  assert.equal(hb1.online_count, 5);
  assert.equal(hb1.offline_count, 0);

  bridge.setSimulatedOffline('192.168.1.14', true);
  const hb2 = await bridge.runHeartbeat(tv.listTvs().tvs);
  assert.equal(hb2.offline_count, 1);
  const invOffline = bridge.getInventory(tv.listTvs().tvs);
  const lgLiving = invOffline.devices.find((d) => d.ip === '192.168.1.14');
  assert.equal(lgLiving?.heartbeat?.online, false);
  assert.equal(lgLiving?.connection_status, 'disconnected');
  assert.equal(invOffline.summary.offline_count, 1);

  bridge.setSimulatedOffline('192.168.1.14', false);
  await bridge.runHeartbeat(tv.listTvs().tvs);
  const invBack = bridge.getInventory(tv.listTvs().tvs);
  const lgBack = invBack.devices.find((d) => d.ip === '192.168.1.14');
  assert.equal(lgBack?.heartbeat?.online, true);
  assert.equal(lgBack?.connection_status, 'connected');
});

test('Pairing Log records real-time handshake, error, success, and heartbeat debug entries and supports clear/filter', async () => {
  const entry = createPairingLogEntry({
    level: 'error',
    category: 'pair',
    brand: 'hisense',
    ip: '192.168.1.82',
    message: 'Rejected PIN',
    detail: 'Expected 4 digits',
    timestamp: Date.UTC(2026, 0, 1, 12, 30, 45),
  });
  const line = formatPairingLogLine(entry);
  assert.ok(line.includes('ERROR'));
  assert.ok(line.includes('[pair]'));
  assert.ok(line.includes('192.168.1.82 HISENSE'));
  assert.ok(line.includes('Rejected PIN | Expected 4 digits'));

  const bridge = new UniversalTvBridge({ liveLanEnabled: false });
  assert.ok(bridge.getPairingLogs().length >= 1);

  await bridge.initiateHandshake({ ip: '192.168.1.82', brand: 'hisense' });
  const badPin = await bridge.pairTv({ ip: '192.168.1.82', brand: 'hisense', pin: '12' });
  assert.equal(badPin.ok, false);

  const okPin = await bridge.pairTv({ ip: '192.168.1.82', brand: 'hisense', pin: '4821' });
  assert.equal(okPin.ok, true);

  const hisenseLogs = bridge.getPairingLogs({ ip: '192.168.1.82' });
  assert.ok(hisenseLogs.some((l) => l.category === 'handshake' && l.ip === '192.168.1.82'));
  assert.ok(hisenseLogs.some((l) => l.level === 'error' && l.message.includes('expected 4 digits')));
  assert.ok(hisenseLogs.some((l) => l.level === 'success' && l.message.includes('MQTT PIN accepted')));

  const errOnly = bridge.getPairingLogs({ level: 'error' });
  assert.equal(errOnly.length, 1);

  bridge.clearPairingLogs();
  assert.equal(bridge.getPairingLogs().length, 0);
});

test('computeSignalStrength and sortInventoryDevices accurately score and sort by signal strength, brand, status, and priority', async () => {
  const excellent = computeSignalStrength({ rttMs: 10, online: true });
  assert.equal(excellent.bars, 4);
  assert.equal(excellent.label, 'Excellent');
  assert.ok(excellent.score >= 80 && excellent.rssi_dbm !== null && excellent.rssi_dbm >= -52);

  const good = computeSignalStrength({ rttMs: 30, online: true });
  assert.equal(good.bars, 3);
  assert.equal(good.label, 'Good');

  const fair = computeSignalStrength({ rttMs: 55, online: true });
  assert.equal(fair.bars, 2);
  assert.equal(fair.label, 'Fair');

  const weak = computeSignalStrength({ rttMs: 95, online: true });
  assert.equal(weak.bars, 1);
  assert.equal(weak.label, 'Weak');

  const offline = computeSignalStrength({ rttMs: 12, online: false });
  assert.equal(offline.bars, 0);
  assert.equal(offline.score, 0);
  assert.equal(offline.rssi_dbm, null);
  assert.equal(offline.label, 'Offline');

  const sampleDevices = [
    {
      ip: '192.168.1.52',
      name: 'Sony Bravia',
      brand: 'sony',
      brand_label: 'Sony Bravia',
      connection_status: 'disconnected' as const,
      rtt_ms: 55,
      signal_strength: fair,
      requires_encrypted_handshake: true,
      paired: false,
    },
    {
      ip: '192.168.1.60',
      name: 'Living Room Shield',
      brand: 'androidtv',
      brand_label: 'Android TV / Google TV',
      connection_status: 'pairing' as const,
      rtt_ms: 95,
      signal_strength: weak,
      requires_encrypted_handshake: true,
      paired: false,
    },
    {
      ip: '192.168.1.14',
      name: 'LG OLED C3',
      brand: 'lg',
      brand_label: 'LG webOS',
      connection_status: 'connected' as const,
      active: true,
      rtt_ms: 10,
      signal_strength: excellent,
      requires_encrypted_handshake: false,
      paired: true,
    },
    {
      ip: '192.168.1.70',
      name: 'Fire TV Cube',
      brand: 'firetv',
      brand_label: 'Amazon Fire TV',
      connection_status: 'disconnected' as const,
      rtt_ms: null,
      signal_strength: offline,
      requires_encrypted_handshake: true,
      paired: false,
    },
  ];

  // Signal descending (strongest first -> offline last)
  const bySignalDesc = sortInventoryDevices(sampleDevices, 'signal', 'desc');
  assert.deepEqual(
    bySignalDesc.map((d) => d.brand),
    ['lg', 'sony', 'androidtv', 'firetv'],
  );

  // Signal ascending (weakest/offline first)
  const bySignalAsc = sortInventoryDevices(sampleDevices, 'signal', 'asc');
  assert.deepEqual(
    bySignalAsc.map((d) => d.brand),
    ['firetv', 'androidtv', 'sony', 'lg'],
  );

  // Brand A-Z (Amazon Fire TV, Android TV / Google TV, LG webOS, Sony Bravia)
  const byBrandAsc = sortInventoryDevices(sampleDevices, 'brand', 'asc');
  assert.deepEqual(
    byBrandAsc.map((d) => d.brand),
    ['firetv', 'androidtv', 'lg', 'sony'],
  );

  // Brand Z-A
  const byBrandDesc = sortInventoryDevices(sampleDevices, 'brand', 'desc');
  assert.deepEqual(
    byBrandDesc.map((d) => d.brand),
    ['sony', 'lg', 'androidtv', 'firetv'],
  );

  // Connection status (pairing > connected > disconnected)
  const byStatus = sortInventoryDevices(sampleDevices, 'status', 'desc');
  assert.deepEqual(
    byStatus.map((d) => d.connection_status),
    ['pairing', 'connected', 'disconnected', 'disconnected'],
  );

  // Smart priority respects selectedIp first
  const byPriority = sortInventoryDevices(sampleDevices, 'priority', 'desc', '192.168.1.52');
  assert.equal(byPriority[0].ip, '192.168.1.52');

  // Bridge inventory attaches signal_strength and drops offline TVs to 0 bars
  const tv = new VirtualLgTvController();
  const bridge = new UniversalTvBridge({ liveLanEnabled: false });
  bridge.setSimulatedOffline('192.168.1.14', true);
  await bridge.runHeartbeat(tv.listTvs().tvs);
  const inv = bridge.getInventory(tv.listTvs().tvs);
  assert.ok(inv.devices.every((d) => d.signal_strength && typeof d.signal_strength.score === 'number'));
  const offlineLg = inv.devices.find((d) => d.ip === '192.168.1.14');
  assert.equal(offlineLg?.signal_strength?.bars, 0);
  assert.equal(offlineLg?.signal_strength?.score, 0);
  assert.equal(offlineLg?.signal_strength?.label, 'Offline');
});



