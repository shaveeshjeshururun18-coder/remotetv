import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_RELAY_LIMITS,
  buildBridgeStatePayload,
  isBridgeConsideredOnline,
  mapCloudCommandToLocalAction,
  mapRemoteActionToCloudCommand,
  normalizeCloudTvBrand,
  sanitizeCloudId,
} from './cloudRelay';

test('sanitizeCloudId enforces Firestore ID regex and 128-char limit', () => {
  assert.equal(sanitizeCloudId('Living Room TV #1!'), 'Living_Room_TV_1');
  assert.match(sanitizeCloudId('$$$'), CLOUD_RELAY_LIMITS.idPattern);
  assert.ok(sanitizeCloudId('a'.repeat(300)).length <= 128);
});

test('normalizeCloudTvBrand maps aliases to allowed blueprint enum values', () => {
  assert.equal(normalizeCloudTvBrand('LG webOS'), 'lg');
  assert.equal(normalizeCloudTvBrand('Samsung Tizen'), 'samsung');
  assert.equal(normalizeCloudTvBrand('Sony Bravia'), 'sony');
  assert.equal(normalizeCloudTvBrand('Fire TV Stick'), 'firetv');
  assert.equal(normalizeCloudTvBrand('Xiaomi PatchWall'), 'mitv');
  assert.equal(normalizeCloudTvBrand('Hisense VIDAA'), 'hisense');
  assert.equal(normalizeCloudTvBrand('Google TV'), 'android');
});

test('mapRemoteActionToCloudCommand and mapCloudCommandToLocalAction round-trip cleanly', () => {
  const volCmd = mapRemoteActionToCloudCommand({ action: 'vol_set', value: 142 });
  assert.deepEqual(volCmd, { action: 'vol_set', targetValue: '100' });
  assert.deepEqual(mapCloudCommandToLocalAction(volCmd), { action: 'vol_set', value: 100 });

  const appCmd = mapRemoteActionToCloudCommand({ action: 'app', id: 'netflix' });
  assert.deepEqual(appCmd, { action: 'app', targetValue: 'netflix' });
  assert.deepEqual(mapCloudCommandToLocalAction(appCmd), { action: 'app', id: 'netflix' });

  const msgCmd = mapRemoteActionToCloudCommand({ action: 'message', text: 'x'.repeat(250) });
  assert.equal(msgCmd?.action, 'message');
  assert.equal(msgCmd?.targetValue.length, CLOUD_RELAY_LIMITS.targetValueMax);

  assert.equal(mapRemoteActionToCloudCommand({ action: 'unknown_hack' }), null);
  assert.equal(mapCloudCommandToLocalAction({ action: 'drop_table', targetValue: '' }), null);
});

test('buildBridgeStatePayload clamps all strings and volume within blueprint limits', () => {
  const built = buildBridgeStatePayload({
    ownerId: 'uid_abc_123',
    name: 'N'.repeat(120),
    room: 'R'.repeat(80),
    tvName: 'T'.repeat(120),
    tvBrand: 'Samsung QLED',
    tvIp: '192.168.1.31',
    bridgeHostLabel: 'Home Laptop',
    online: true,
    power: true,
    volume: 135,
    muted: false,
    activeApp: 'Netflix',
    soundMode: 'Cinema',
  });

  assert.equal(built.name.length, CLOUD_RELAY_LIMITS.nameMax);
  assert.equal(built.room.length, CLOUD_RELAY_LIMITS.roomMax);
  assert.equal(built.tvName.length, CLOUD_RELAY_LIMITS.tvNameMax);
  assert.equal(built.tvBrand, 'samsung');
  assert.equal(built.volume, 100);
});

test('isBridgeConsideredOnline marks stale heartbeats offline accurately', () => {
  const now = 1_000_000;
  assert.equal(isBridgeConsideredOnline(false, now - 5_000, now), false);
  assert.equal(isBridgeConsideredOnline(true, now - 20_000, now), true);
  assert.equal(isBridgeConsideredOnline(true, now - 120_000, now), false);
});
