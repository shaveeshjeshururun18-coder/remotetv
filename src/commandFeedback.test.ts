import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCommandFeedback, formatBrandLabel, isHighFrequencyAction } from './commandFeedback';

test('formatBrandLabel maps known TV brand keys to human-readable labels', () => {
  assert.equal(formatBrandLabel('lg'), 'LG webOS');
  assert.equal(formatBrandLabel('samsung'), 'Samsung Tizen');
  assert.equal(formatBrandLabel('roku'), 'Roku');
  assert.equal(formatBrandLabel('sony'), 'Sony Bravia');
  assert.equal(formatBrandLabel('androidtv'), 'Android TV');
  assert.equal(formatBrandLabel('hisense'), 'Hisense VIDAA');
  assert.equal(formatBrandLabel('vizio'), 'Vizio SmartCast');
});

test('isHighFrequencyAction flags continuous controls to avoid toast spam', () => {
  assert.equal(isHighFrequencyAction('vol_up'), true);
  assert.equal(isHighFrequencyAction('volume_set'), true);
  assert.equal(isHighFrequencyAction('move'), true);
  assert.equal(isHighFrequencyAction('app'), false);
  assert.equal(isHighFrequencyAction('power_on'), false);
});

test('classifyCommandFeedback reports honest unsupported, timeout, and failure states', () => {
  const unsupported = classifyCommandFeedback({
    httpOk: true,
    brand: 'samsung',
    action: 'volume_set',
    bridge: { status: 'unsupported', reason: 'Samsung Tizen only supports volume up/down' },
  });
  assert.equal(unsupported.shouldShow, true);
  assert.equal(unsupported.status, 'unsupported');
  assert.equal(unsupported.tone, 'warn');
  assert.match(unsupported.message, /Samsung Tizen/);

  const timeout = classifyCommandFeedback({
    httpOk: true,
    brand: 'roku',
    action: 'key',
    bridge: { status: 'timed_out' },
  });
  assert.equal(timeout.shouldShow, true);
  assert.equal(timeout.status, 'timed_out');
  assert.equal(timeout.tone, 'error');
  assert.match(timeout.message, /timed out/i);

  const networkFail = classifyCommandFeedback({
    httpOk: false,
    brand: 'lg',
    action: 'app',
    networkError: true,
  });
  assert.equal(networkFail.shouldShow, true);
  assert.equal(networkFail.status, 'failed');
  assert.equal(networkFail.tone, 'error');
});

test('classifyCommandFeedback flags pairing-required responses and suppresses noisy continuous ACKs', () => {
  const needsPair = classifyCommandFeedback({
    httpOk: true,
    brand: 'androidtv',
    action: 'key',
    bridge: { requires_encrypted_handshake: true, paired: false },
  });
  assert.equal(needsPair.autoOpenPairing, true);
  assert.equal(needsPair.tone, 'warn');

  const ackContinuous = classifyCommandFeedback({
    httpOk: true,
    brand: 'lg',
    action: 'vol_up',
    bridge: { status: 'acknowledged', latency_ms: 42 },
  });
  assert.equal(ackContinuous.shouldShow, false);
  assert.equal(ackContinuous.status, 'acknowledged');

  const ackApp = classifyCommandFeedback({
    httpOk: true,
    brand: 'lg',
    action: 'app',
    bridge: { status: 'acknowledged', latency_ms: 38 },
  });
  assert.equal(ackApp.shouldShow, true);
  assert.equal(ackApp.tone, 'success');
  assert.equal(ackApp.message, 'Sent to LG webOS · 38ms');
});
