import test from 'node:test';
import assert from 'node:assert/strict';
import { getAppVisualMeta, normalizeAppKey } from './appIcons';

test('normalizeAppKey and getAppVisualMeta map major streaming and TV apps to crisp vector icons', () => {
  const cases: Array<[string, string]> = [
    ['youtube.leanback.v4', 'youtube'],
    ['Netflix', 'netflix'],
    ['amazon.prime', 'prime'],
    ['Disney+ Hotstar', 'hotstar'],
    ['JioCinema', 'jiocinema'],
    ['SonyLIV', 'sonyliv'],
    ['com.webos.app.livetv', 'livetv'],
    ['Music Player', 'music'],
    ['Photo & Video', 'photos'],
    ['Web Browser', 'browser'],
  ];

  for (const [raw, expected] of cases) {
    assert.equal(normalizeAppKey(raw), expected);
    const meta = getAppVisualMeta(raw);
    assert.equal(meta.id, expected);
    assert.ok(meta.svgInner.includes('<'), `Expected SVG markup for ${raw}`);
    assert.ok(meta.accentColor.startsWith('#'));
  }

  const fallback = getAppVisualMeta('Custom Unknown App');
  assert.equal(fallback.id, 'generic');
  assert.ok(fallback.svgInner.includes('<rect'));
});
