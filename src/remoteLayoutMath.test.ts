import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNavTabLayout } from './remoteLayoutMath';

test('desktop and mobile share the classic 3-tab switcher (Keypad, Trackpad, 123)', () => {
  const desktop = computeNavTabLayout({
    requestedMode: 'trackpad',
    isMobileViewport: false,
    supportsTrackpad: true,
  });
  const mobile = computeNavTabLayout({
    requestedMode: 'numpad',
    isMobileViewport: true,
    supportsTrackpad: true,
  });
  assert.deepEqual(desktop.visibleTabs, ['dpad', 'trackpad', 'numpad']);
  assert.equal(desktop.sliderTranslatePercent, 100);
  assert.deepEqual(mobile.visibleTabs, ['dpad', 'trackpad', 'numpad']);
  assert.equal(mobile.sliderTranslatePercent, 200);
});

test('unknown navigation mode falls back cleanly to dpad', () => {
  const res = computeNavTabLayout({
    requestedMode: 'apps',
    isMobileViewport: true,
    supportsTrackpad: true,
  });
  assert.equal(res.activeMode, 'dpad');
  assert.equal(res.activeIndex, 0);
  assert.equal(res.sliderTranslatePercent, 0);
});

test('hides Trackpad cleanly when TV lacks pointer support', () => {
  const res = computeNavTabLayout({
    requestedMode: 'numpad',
    isMobileViewport: true,
    supportsTrackpad: false,
  });
  assert.deepEqual(res.visibleTabs, ['dpad', 'numpad']);
  assert.equal(res.activeMode, 'numpad');
  assert.equal(res.tabCount, 2);
  assert.equal(res.sliderTranslatePercent, 100);
});
