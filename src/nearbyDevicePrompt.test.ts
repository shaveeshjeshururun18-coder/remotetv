import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBestNearbyCandidate, buildNearbyPromptCopy } from './nearbyDevicePrompt';

test('pickBestNearbyCandidate excludes active, offline, and dismissed devices and ranks strongest signal first', () => {
  const devices = [
    {
      ip: '192.168.1.2',
      name: 'LG 32LM636BPTB',
      brand: 'lg',
      brand_label: 'LG',
      active: true,
      paired: true,
      signal_strength: { score: 94, bars: 4 as const, rssi_dbm: -45, label: 'Excellent' as const },
    },
    {
      ip: '192.168.1.44',
      name: 'Roku TCL 65R655 (Studio)',
      brand: 'roku',
      brand_label: 'Roku',
      active: false,
      paired: true,
      discovery_protocol: 'SSDP',
      rtt_ms: 16,
      signal_strength: { score: 87, bars: 4 as const, rssi_dbm: -49, label: 'Excellent' as const },
    },
    {
      ip: '192.168.1.52',
      name: 'Sony Bravia XR-65A80L',
      brand: 'sony',
      brand_label: 'Sony',
      active: false,
      paired: false,
      requires_encrypted_handshake: true,
      discovery_protocol: 'SSDP',
      rtt_ms: 28,
      signal_strength: { score: 76, bars: 3 as const, rssi_dbm: -54, label: 'Good' as const },
    },
    {
      ip: '192.168.1.99',
      name: 'Offline TV',
      brand: 'samsung',
      brand_label: 'Samsung',
      active: false,
      heartbeat: { online: false, rtt_ms: null },
      signal_strength: { score: 0, bars: 0 as const, rssi_dbm: null, label: 'Offline' as const },
    },
  ];

  const first = pickBestNearbyCandidate(devices, [], '192.168.1.2');
  assert.equal(first.nearbyCount, 2);
  assert.equal(first.candidate?.ip, '192.168.1.44');

  const afterDismiss = pickBestNearbyCandidate(devices, ['192.168.1.44'], '192.168.1.2');
  assert.equal(afterDismiss.nearbyCount, 1);
  assert.equal(afterDismiss.candidate?.ip, '192.168.1.52');

  const noneLeft = pickBestNearbyCandidate(devices, ['192.168.1.44', '192.168.1.52'], '192.168.1.2');
  assert.equal(noneLeft.candidate, null);
  assert.equal(noneLeft.nearbyCount, 0);
});

test('buildNearbyPromptCopy adapts CTA and wording for desktop vs mobile and encrypted vs direct LAN TVs', () => {
  const directCopy = buildNearbyPromptCopy(
    {
      ip: '192.168.1.44',
      name: 'Roku TCL 65R655',
      brand: 'roku',
      brand_label: 'Roku',
      paired: true,
      requires_encrypted_handshake: false,
      discovery_protocol: 'SSDP',
      signal_strength: { score: 86, bars: 4, rssi_dbm: -49, label: 'Excellent' },
    },
    3,
    'desktop',
  );
  assert.equal(directCopy.headline, 'Connect to nearby Roku TCL 65R655?');
  assert.equal(directCopy.ctaLabel, 'Connect');
  assert.equal(directCopy.requiresPairing, false);
  assert.ok(directCopy.subtitle.includes('+2 more nearby'));

  const encryptedMobile = buildNearbyPromptCopy(
    {
      ip: '192.168.1.68',
      name: 'Google TV Streamer',
      brand: 'androidtv',
      brand_label: 'Android TV',
      paired: false,
      requires_encrypted_handshake: true,
      discovery_protocol: 'mDNS',
      signal_strength: { score: 78, bars: 3, rssi_dbm: -53, label: 'Good' },
    },
    1,
    'mobile',
  );
  assert.equal(encryptedMobile.headline, 'Connect to Google TV Streamer?');
  assert.equal(encryptedMobile.ctaLabel, 'Pair & Connect');
  assert.equal(encryptedMobile.requiresPairing, true);
  assert.equal(encryptedMobile.signalLabel, '78% · mDNS');
});
