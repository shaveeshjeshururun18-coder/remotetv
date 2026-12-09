/**
 * Scroll-Safe Tap & Gesture Guard
 * Prevents accidental/random control clicks while scrolling up and down
 * across touchscreens, mobile WebViews, trackpads, and mouse wheels.
 */

export interface ScrollGuardOptions {
  /** Maximum pointer travel (px) before a press is classified as a scroll/drag rather than a tap. */
  dragThresholdPx?: number;
  /** Cooldown (ms) after any scroll event during which taps/clicks are suppressed (momentum-scroll guard). */
  scrollCooldownMs?: number;
  /** Cooldown (ms) after a dragged pointer lifts during which synthetic trailing clicks are suppressed. */
  postDragCooldownMs?: number;
}

export interface PointerDownEventInput {
  pointerId: number;
  x: number;
  y: number;
  pointerType?: string;
  now: number;
  isExempt?: boolean;
}

export interface PointerMoveEventInput {
  pointerId: number;
  x: number;
  y: number;
  now: number;
}

export interface PointerUpEventInput {
  pointerId: number;
  now: number;
}

export interface ClickCheckInput {
  now: number;
  isTrusted?: boolean;
  detail?: number;
  isExempt?: boolean;
}

export interface TapDecision {
  allowTap: boolean;
  reason: 'ok' | 'moved' | 'scrolled' | 'momentum_scroll' | 'exempt' | 'no_active_pointer';
}

interface ActivePress {
  pointerId: number;
  startX: number;
  startY: number;
  pointerType: string;
  startTime: number;
  moved: boolean;
  scrolled: boolean;
  startedDuringScroll: boolean;
  isExempt: boolean;
}

export interface ScrollGestureGuard {
  onScroll(now: number): void;
  onWheel(now: number): void;
  onPointerDown(input: PointerDownEventInput): void;
  onPointerMove(input: PointerMoveEventInput): { isDrag: boolean; dx: number; dy: number };
  onPointerUp(input: PointerUpEventInput): TapDecision;
  onPointerCancel(pointerId: number, now: number): void;
  shouldSuppressClick(input: ClickCheckInput): boolean;
  isScrollingRecently(now: number): boolean;
  getBlockedCount(): number;
  reset(): void;
}

export function classifyAxisIntent(dx: number, dy: number, thresholdPx = 8): 'undecided' | 'vertical' | 'horizontal' {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (Math.hypot(absX, absY) < thresholdPx) return 'undecided';
  if (absY > absX * 1.15) return 'vertical';
  return 'horizontal';
}

export function createScrollGestureGuard(options: ScrollGuardOptions = {}): ScrollGestureGuard {
  const dragThresholdPx = options.dragThresholdPx ?? 10;
  const scrollCooldownMs = options.scrollCooldownMs ?? 240;
  const postDragCooldownMs = options.postDragCooldownMs ?? 420;

  let active: ActivePress | null = null;
  let lastScrollAt = -Infinity;
  let lastWheelAt = -Infinity;
  let suppressClickUntil = -Infinity;
  let blockedCount = 0;

  return {
    onScroll(now: number) {
      lastScrollAt = now;
      if (active && !active.isExempt) {
        active.scrolled = true;
      }
      suppressClickUntil = Math.max(suppressClickUntil, now + scrollCooldownMs);
    },

    onWheel(now: number) {
      lastWheelAt = now;
      lastScrollAt = Math.max(lastScrollAt, now);
      suppressClickUntil = Math.max(suppressClickUntil, now + Math.min(180, scrollCooldownMs));
    },

    onPointerDown(input: PointerDownEventInput) {
      const pointerType = input.pointerType || 'touch';
      const isTouchLike = pointerType === 'touch' || pointerType === 'pen';
      const startedDuringScroll = isTouchLike && (input.now - lastScrollAt < scrollCooldownMs);
      active = {
        pointerId: input.pointerId,
        startX: input.x,
        startY: input.y,
        pointerType,
        startTime: input.now,
        moved: false,
        scrolled: false,
        startedDuringScroll,
        isExempt: Boolean(input.isExempt),
      };
      if (startedDuringScroll && !active.isExempt) {
        suppressClickUntil = Math.max(suppressClickUntil, input.now + postDragCooldownMs);
      }
    },

    onPointerMove(input: PointerMoveEventInput) {
      if (!active || active.pointerId !== input.pointerId) {
        return { isDrag: false, dx: 0, dy: 0 };
      }
      const dx = input.x - active.startX;
      const dy = input.y - active.startY;
      const dist = Math.hypot(dx, dy);
      if (!active.isExempt && dist > dragThresholdPx) {
        active.moved = true;
        suppressClickUntil = Math.max(suppressClickUntil, input.now + postDragCooldownMs);
      }
      return { isDrag: active.moved, dx, dy };
    },

    onPointerUp(input: PointerUpEventInput): TapDecision {
      if (!active || active.pointerId !== input.pointerId) {
        return { allowTap: !this.isScrollingRecently(input.now), reason: 'no_active_pointer' };
      }
      const press = active;
      active = null;

      if (press.isExempt) {
        return { allowTap: true, reason: 'exempt' };
      }
      if (press.scrolled) {
        suppressClickUntil = Math.max(suppressClickUntil, input.now + postDragCooldownMs);
        return { allowTap: false, reason: 'scrolled' };
      }
      if (press.moved) {
        suppressClickUntil = Math.max(suppressClickUntil, input.now + postDragCooldownMs);
        return { allowTap: false, reason: 'moved' };
      }
      if (press.startedDuringScroll) {
        suppressClickUntil = Math.max(suppressClickUntil, input.now + postDragCooldownMs);
        return { allowTap: false, reason: 'momentum_scroll' };
      }
      return { allowTap: true, reason: 'ok' };
    },

    onPointerCancel(pointerId: number, now: number) {
      if (active && active.pointerId === pointerId) {
        if (!active.isExempt) {
          suppressClickUntil = Math.max(suppressClickUntil, now + postDragCooldownMs);
        }
        active = null;
      }
    },

    shouldSuppressClick(input: ClickCheckInput): boolean {
      // Never block programmatic .click() or exempt interactive widgets (inputs/sliders/trackpad)
      if (input.isTrusted === false || input.isExempt) return false;
      // Allow keyboard Enter/Space activations (detail === 0) unless a touch gesture was actively suppressed
      const isKeyboardLikely = input.detail === 0 && input.now >= suppressClickUntil;
      if (isKeyboardLikely) return false;

      if (active && !active.isExempt && (active.moved || active.scrolled || active.startedDuringScroll)) {
        blockedCount += 1;
        return true;
      }
      if (input.now < suppressClickUntil) {
        blockedCount += 1;
        return true;
      }
      if (input.now - lastWheelAt < 140) {
        blockedCount += 1;
        return true;
      }
      return false;
    },

    isScrollingRecently(now: number): boolean {
      return (now - lastScrollAt) < scrollCooldownMs || (now - lastWheelAt) < 180;
    },

    getBlockedCount(): number {
      return blockedCount;
    },

    reset() {
      active = null;
      lastScrollAt = -Infinity;
      lastWheelAt = -Infinity;
      suppressClickUntil = -Infinity;
      blockedCount = 0;
    },
  };
}
