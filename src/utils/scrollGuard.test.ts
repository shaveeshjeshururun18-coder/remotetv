import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAxisIntent, createScrollGestureGuard } from './scrollGuard';

test('allows clean stationary touch tap with zero scroll', () => {
  const guard = createScrollGestureGuard();
  guard.onPointerDown({ pointerId: 1, x: 120, y: 300, pointerType: 'touch', now: 1000 });
  guard.onPointerMove({ pointerId: 1, x: 123, y: 304, now: 1030 });
  const up = guard.onPointerUp({ pointerId: 1, now: 1080 });
  assert.equal(up.allowTap, true);
  assert.equal(up.reason, 'ok');
  assert.equal(guard.shouldSuppressClick({ now: 1090, isTrusted: true, detail: 1 }), false);
});

test('blocks accidental click when user drags finger vertically to scroll', () => {
  const guard = createScrollGestureGuard();
  guard.onPointerDown({ pointerId: 2, x: 150, y: 400, pointerType: 'touch', now: 2000 });
  const mv = guard.onPointerMove({ pointerId: 2, x: 152, y: 350, now: 2040 });
  assert.equal(mv.isDrag, true);
  const up = guard.onPointerUp({ pointerId: 2, now: 2100 });
  assert.equal(up.allowTap, false);
  assert.equal(up.reason, 'moved');
  assert.equal(guard.shouldSuppressClick({ now: 2120, isTrusted: true, detail: 1 }), true);
  assert.equal(guard.getBlockedCount(), 1);
  // Later deliberate tap after cooldown works again
  assert.equal(guard.shouldSuppressClick({ now: 2650, isTrusted: true, detail: 1 }), false);
});

test('blocks accidental click when container scrolls during touch press', () => {
  const guard = createScrollGestureGuard();
  guard.onPointerDown({ pointerId: 3, x: 200, y: 200, pointerType: 'touch', now: 3000 });
  guard.onScroll(3045);
  const up = guard.onPointerUp({ pointerId: 3, now: 3090 });
  assert.equal(up.allowTap, false);
  assert.equal(up.reason, 'scrolled');
  assert.equal(guard.shouldSuppressClick({ now: 3110, isTrusted: true, detail: 1 }), true);
});

test('blocks accidental click when tapping to stop momentum scroll', () => {
  const guard = createScrollGestureGuard({ scrollCooldownMs: 240 });
  guard.onScroll(5000);
  guard.onPointerDown({ pointerId: 4, x: 180, y: 240, pointerType: 'touch', now: 5120 });
  const up = guard.onPointerUp({ pointerId: 4, now: 5180 });
  assert.equal(up.allowTap, false);
  assert.equal(up.reason, 'momentum_scroll');
  assert.equal(guard.shouldSuppressClick({ now: 5190, isTrusted: true, detail: 1 }), true);
});

test('blocks stray click immediately during mousewheel scrolling, then allows normal click', () => {
  const guard = createScrollGestureGuard();
  guard.onWheel(8000);
  assert.equal(guard.isScrollingRecently(8050), true);
  assert.equal(guard.shouldSuppressClick({ now: 8050, isTrusted: true, detail: 1 }), true);
  assert.equal(guard.shouldSuppressClick({ now: 8300, isTrusted: true, detail: 1 }), false);
});

test('never blocks programmatic clicks or exempt widgets', () => {
  const guard = createScrollGestureGuard();
  guard.onScroll(9000);
  assert.equal(guard.shouldSuppressClick({ now: 9020, isTrusted: false, detail: 1 }), false);
  assert.equal(guard.shouldSuppressClick({ now: 9020, isTrusted: true, detail: 1, isExempt: true }), false);
});

test('classifyAxisIntent distinguishes horizontal volume scrub from vertical page scroll', () => {
  assert.equal(classifyAxisIntent(3, 2, 8), 'undecided');
  assert.equal(classifyAxisIntent(6, 22, 8), 'vertical');
  assert.equal(classifyAxisIntent(24, 5, 8), 'horizontal');
});
