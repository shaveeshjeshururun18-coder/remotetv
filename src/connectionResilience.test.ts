import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMagicPacket,
  diagnoseTvConnection,
  getBrandWakeAndNetworkChecklist,
  isValidIpv4,
  normalizeMacAddress,
  resolveBroadcastTargets,
  resolveHealedIp,
  type DiscoveredTvCandidate,
} from './connectionResilience.ts';

test('normalizeMacAddress and buildMagicPacket construct a valid 102-byte Wake-on-LAN frame', () => {
  assert.equal(normalizeMacAddress('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF');
  assert.equal(normalizeMacAddress('invalid'), '');

  const packet = buildMagicPacket('a8:23:fe:11:22:33');
  assert.ok(packet);
  assert.equal(packet.length, 102);
  for (let i = 0; i < 6; i++) {
    assert.equal(packet[i], 0xff);
  }
  assert.equal(packet.subarray(6, 12).toString('hex'), 'a823fe112233');
  assert.equal(packet.subarray(96, 102).toString('hex'), 'a823fe112233');
  assert.equal(buildMagicPacket('not-a-mac'), null);
});

test('resolveBroadcastTargets includes global broadcast and directed /24 subnet broadcasts', () => {
  const targets = resolveBroadcastTargets('192.168.1.42', ['192.168.1.10', '10.0.0.5']);
  assert.ok(targets.includes('255.255.255.255'));
  assert.ok(targets.includes('192.168.1.255'));
  assert.ok(targets.includes('10.0.0.255'));
  assert.equal(isValidIpv4('192.168.1.42'), true);
  assert.equal(isValidIpv4('999.1.1.1'), false);
});

test('resolveHealedIp detects router DHCP IP changes via MAC address and unique brand+name fallback', () => {
  const discovered: DiscoveredTvCandidate[] = [
    {
      ip: '192.168.1.88',
      brand: 'lg',
      name: 'LG OLED55C2',
      model: 'OLED55C2',
      mac: 'A8:23:FE:AA:BB:CC',
    },
  ];

  const byMac = resolveHealedIp(
    { ip: '192.168.1.14', brand: 'lg', mac: 'a8-23-fe-aa-bb-cc', name: 'Old Alias' },
    discovered
  );
  assert.equal(byMac.healed, true);
  assert.equal(byMac.matchedBy, 'mac');
  assert.equal(byMac.newIp, '192.168.1.88');

  const byName = resolveHealedIp(
    { ip: '192.168.1.14', brand: 'lg', name: 'LG OLED55C2' },
    discovered
  );
  assert.equal(byName.healed, true);
  assert.equal(byName.matchedBy, 'brand_name');
  assert.equal(byName.newIp, '192.168.1.88');

  const exact = resolveHealedIp(
    { ip: '192.168.1.88', brand: 'lg', mac: 'A8:23:FE:AA:BB:CC' },
    discovered
  );
  assert.equal(exact.healed, false);
  assert.equal(exact.matchedBy, 'exact_ip');
});

test('diagnoseTvConnection identifies subnet mismatch, deep standby without MAC, and DHCP drift', () => {
  const discovered: DiscoveredTvCandidate[] = [
    {
      ip: '192.168.1.99',
      brand: 'samsung',
      name: 'Samsung QN55',
      model: 'QN55',
      mac: 'CC:4B:73:11:22:33',
    },
  ];

  const offlineReport = diagnoseTvConnection({
    tvIp: '192.168.1.31',
    brand: 'samsung',
    mac: 'CC:4B:73:11:22:33',
    localIps: ['10.0.0.15'],
    tcpPortOpen: false,
    latencyMs: null,
    discovered,
    savedName: 'Samsung QN55',
  });

  assert.equal(offlineReport.overallStatus, 'offline');
  assert.ok(offlineReport.healedCandidate);
  assert.equal(offlineReport.healedCandidate?.newIp, '192.168.1.99');
  assert.equal(
    offlineReport.checks.find((c) => c.id === 'subnet_match')?.status,
    'warn'
  );
  assert.equal(
    offlineReport.checks.find((c) => c.id === 'port_reachable')?.status,
    'fail'
  );
  assert.ok(getBrandWakeAndNetworkChecklist('samsung').length >= 2);

  const healthyReport = diagnoseTvConnection({
    tvIp: '192.168.1.99',
    brand: 'samsung',
    mac: 'CC:4B:73:11:22:33',
    localIps: ['192.168.1.12'],
    tcpPortOpen: true,
    latencyMs: 14,
    discovered,
  });
  assert.equal(healthyReport.overallStatus, 'healthy');
  assert.equal(healthyReport.healedCandidate, null);
});
