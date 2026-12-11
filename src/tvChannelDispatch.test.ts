import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchChannelTuneSequence } from './tvChannelDispatch.ts';
import type { BridgeDispatchResult } from './universalBridge.ts';

function makeResult(overrides: Partial<BridgeDispatchResult>): BridgeDispatchResult {
  return {
    ok: true,
    status: 'acknowledged',
    brand: 'lg',
    protocol: 'webOS SSAP',
    summary: 'Delivered digit',
    liveAttempted: true,
    liveDelivered: true,
    ...overrides,
  };
}

test('dispatchChannelTuneSequence reports acknowledged and confirmed=true only when every digit is live-delivered', async () => {
  const accepted: string[] = [];
  const report = await dispatchChannelTuneSequence({
    channelNumber: '402',
    brandLabel: 'LG',
    dispatchDigit: async (digit) => makeResult({ summary: `Sent ${digit}` }),
    onDigitAccepted: (d) => accepted.push(d),
  });

  assert.equal(report.ok, true);
  assert.equal(report.confirmed, true);
  assert.equal(report.status, 'acknowledged');
  assert.equal(report.attemptedCount, 3);
  assert.equal(report.confirmedCount, 3);
  assert.equal(report.failedCount, 0);
  assert.deepEqual(accepted, ['4', '0', '2']);
});

test('dispatchChannelTuneSequence reports partial_failure and ok=false when one digit fails mid-sequence', async () => {
  const accepted: string[] = [];
  const report = await dispatchChannelTuneSequence({
    channelNumber: '125',
    brandLabel: 'Samsung',
    dispatchDigit: async (digit) => {
      if (digit === '2') {
        return makeResult({
          ok: false,
          status: 'failed',
          liveDelivered: false,
          liveError: 'WebSocket connection reset',
          summary: 'Failed sending digit 2',
        });
      }
      return makeResult({ summary: `Delivered ${digit}` });
    },
    onDigitAccepted: (d) => accepted.push(d),
  });

  assert.equal(report.ok, false);
  assert.equal(report.confirmed, false);
  assert.equal(report.status, 'partial_failure');
  assert.equal(report.succeededCount, 2);
  assert.equal(report.failedCount, 1);
  assert.equal(report.dispatches[1].ok, false);
  assert.match(report.dispatches[1].error || '', /connection reset/i);
  assert.deepEqual(accepted, ['1', '5']);
});

test('dispatchChannelTuneSequence reports encoded (confirmed=false) when adapter encodes without live LAN delivery', async () => {
  const report = await dispatchChannelTuneSequence({
    channelNumber: '7',
    brandLabel: 'Sony',
    dispatchDigit: async (digit) =>
      makeResult({
        ok: true,
        status: 'encoded',
        liveAttempted: false,
        liveDelivered: false,
        summary: `Encoded ${digit}`,
      }),
  });

  assert.equal(report.ok, true);
  assert.equal(report.confirmed, false);
  assert.equal(report.status, 'encoded');
  assert.equal(report.encodedCount, 1);
  assert.equal(report.confirmedCount, 0);
});

test('dispatchChannelTuneSequence reports unsupported and ok=false when adapter rejects digit tuning', async () => {
  const report = await dispatchChannelTuneSequence({
    channelNumber: '99',
    brandLabel: 'Custom',
    dispatchDigit: async () =>
      makeResult({
        ok: false,
        status: 'unsupported',
        liveAttempted: false,
        liveDelivered: false,
        summary: 'Numeric channel digits unsupported',
      }),
  });

  assert.equal(report.ok, false);
  assert.equal(report.confirmed, false);
  assert.equal(report.status, 'unsupported');
  assert.equal(report.unsupportedCount, 2);
});
