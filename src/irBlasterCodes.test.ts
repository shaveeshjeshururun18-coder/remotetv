import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIrSignal,
  encodeNecPattern,
  encodeSamsung32Pattern,
  encodeSirc12Pattern,
  listIrBrandSummaries,
} from './irBlasterCodes.ts';

test('NEC, Samsung32, and Sony SIRC-12 encoders produce valid positive microsecond pulse arrays', () => {
  const nec = encodeNecPattern(0x20df10ef);
  assert.equal(nec.length, 67); // 2 leader + 64 data + 1 trailer
  assert.equal(nec[0], 9000);
  assert.equal(nec[1], 4500);
  assert.ok(nec.every((v) => v > 0));

  const sam = encodeSamsung32Pattern(0xe0e040bf);
  assert.equal(sam.length, 67);
  assert.equal(sam[0], 4500);
  assert.equal(sam[1], 4500);

  const sony = encodeSirc12Pattern(0x095);
  assert.equal(sony.length, 25); // 1 leader + 24 bit pulses
  assert.equal(sony[0], 2400);
});

test('buildIrSignal resolves TV brands, aliases, soundbar, and rejects unknown commands', () => {
  const lgPower = buildIrSignal('lg', 'power');
  assert.ok(lgPower);
  assert.equal(lgPower.frequencyHz, 38000);
  assert.equal(lgPower.protocol, 'nec');
  assert.equal(lgPower.hexCode, '0x20DF10EF');
  assert.ok(lgPower.durationMs > 50);

  const sonyVol = buildIrSignal('sony', 'vol_up');
  assert.ok(sonyVol);
  assert.equal(sonyVol.frequencyHz, 40000);
  assert.equal(sonyVol.protocol, 'sony_sirc12');

  const tclMute = buildIrSignal('tcl', 'mute');
  assert.ok(tclMute);
  assert.equal(tclMute.brand, 'roku');

  const sb = buildIrSignal('soundbar', 'vol_down');
  assert.ok(sb);
  assert.equal(sb.brand, 'soundbar');

  assert.equal(buildIrSignal('lg', 'nonexistent_cmd'), null);
  assert.ok(listIrBrandSummaries().length >= 6);
});
