import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUniversalPointerDispatch,
  resolveBrandPointerProfile,
  translatePointerDeltaToSwipe,
} from "./universalPointer.ts";

test("resolveBrandPointerProfile selects native cursor or universal touch swipe per TV brand", () => {
  const lg = resolveBrandPointerProfile("lg", "auto");
  assert.equal(lg.transport, "lg-ssap-pointer");
  assert.equal(lg.effectiveMode, "cursor");
  assert.equal(lg.supportsNativeCursor, true);

  for (const androidBrand of ["androidtv", "googletv", "firetv", "mitv"]) {
    const profile = resolveBrandPointerProfile(androidBrand, "auto");
    assert.equal(profile.transport, "adb-virtual-mouse");
    assert.equal(profile.effectiveMode, "cursor");
    assert.equal(profile.supportsNativeCursor, true);
  }

  // Samsung, Sony, Roku, TCL, Hisense, Vizio, and Philips use real directional Touch Swipe
  // rather than claiming unsupported native cursor coordinates
  for (const swipeBrand of ["samsung", "sony", "roku", "tcl", "hisense", "vizio", "philips"]) {
    const profile = resolveBrandPointerProfile(swipeBrand, "auto");
    assert.equal(profile.transport, "universal-dpad-swipe");
    assert.equal(profile.effectiveMode, "swipe");
    assert.equal(profile.supportsNativeCursor, false);

    // Even if cursor is explicitly requested, non-cursor TVs safely stay in Touch Swipe mode
    const forced = resolveBrandPointerProfile(swipeBrand, "cursor");
    assert.equal(forced.effectiveMode, "swipe");
    assert.equal(forced.supportsNativeCursor, false);
  }

  // Cursor-capable TVs can cleanly switch between Cursor and Swipe modes
  const lgSwipe = resolveBrandPointerProfile("lg", "swipe");
  assert.equal(lgSwipe.effectiveMode, "swipe");
  assert.equal(lgSwipe.transport, "universal-dpad-swipe");
  assert.equal(lgSwipe.supportsNativeCursor, true);
});

test("translatePointerDeltaToSwipe translates glides along the dominant axis and resets remainder", () => {
  const sub = translatePointerDeltaToSwipe(0, 0, 12, -8, 36);
  assert.equal(sub.direction, null);
  assert.equal(sub.remX, 12);
  assert.equal(sub.remY, -8);

  const right = translatePointerDeltaToSwipe(sub.remX, sub.remY, 28, 4, 36);
  assert.equal(right.direction, "RIGHT");
  assert.equal(right.remX, 0);
  assert.equal(right.remY, 0);

  const up = translatePointerDeltaToSwipe(0, 0, 5, -42, 36);
  assert.equal(up.direction, "UP");

  const down = translatePointerDeltaToSwipe(0, 0, -4, 44, 36);
  assert.equal(down.direction, "DOWN");

  const left = translatePointerDeltaToSwipe(0, 0, -40, 2, 36);
  assert.equal(left.direction, "LEFT");
});

test("buildUniversalPointerDispatch maps click, back, scroll, swipe, and center cleanly across brands", () => {
  const rokuSwipe = buildUniversalPointerDispatch("roku", "auto", { op: "swipe", direction: "RIGHT" }, 960, 540);
  assert.equal(rokuSwipe.bridgeAction?.name, "RIGHT");

  const sonyClick = buildUniversalPointerDispatch("sony", "auto", { op: "click" }, 640, 360);
  assert.equal(sonyClick.bridgeAction?.name, "ENTER");
  assert.match(sonyClick.commandSummary, /Sony Bravia/);

  const lgBack = buildUniversalPointerDispatch("lg", "auto", { op: "back" }, 960, 540);
  assert.equal(lgBack.bridgeAction?.name, "BACK");

  const scrollDown = buildUniversalPointerDispatch("samsung", "auto", { op: "scroll", dy: -1 }, 960, 540);
  assert.equal(scrollDown.bridgeAction?.name, "DOWN");
});
