export type UniversalPointerMode = "auto" | "cursor" | "swipe";

export type PointerTransport =
  | "lg-ssap-pointer"
  | "adb-virtual-mouse"
  | "tizen-touchpad"
  | "universal-dpad-swipe";

export interface BrandPointerProfile {
  brand: string;
  transport: PointerTransport;
  effectiveMode: "cursor" | "swipe";
  supportsNativeCursor: boolean;
  label: string;
  shortLabel: string;
  hint: string;
}

export interface SwipeTranslationResult {
  direction: "UP" | "DOWN" | "LEFT" | "RIGHT" | null;
  remX: number;
  remY: number;
}

export interface PointerDispatchAction {
  transport: PointerTransport;
  effectiveMode: "cursor" | "swipe";
  bridgeAction?: {
    action: "key" | "mouse";
    name?: string;
    op?: string;
    x?: number;
    y?: number;
    dx?: number;
    dy?: number;
  };
  commandSummary: string;
}

export function normalizeBrandKey(brand: string | undefined | null): string {
  const raw = String(brand || "").toLowerCase().trim();
  if (!raw || raw.includes("lg") || raw.includes("webos")) return "lg";
  if (raw.includes("samsung") || raw.includes("tizen")) return "samsung";
  if (raw.includes("roku")) return "roku";
  if (raw.includes("sony") || raw.includes("bravia")) return "sony";
  if (raw.includes("fire")) return "firetv";
  if (raw.includes("mi") || raw.includes("xiaomi")) return "mitv";
  if (raw.includes("android") || raw.includes("google") || raw.includes("shield")) return "androidtv";
  if (raw.includes("hisense") || raw.includes("vidaa")) return "hisense";
  if (raw.includes("vizio") || raw.includes("smartcast")) return "vizio";
  if (raw.includes("philips") || raw.includes("jointspace") || raw.includes("ambilight")) return "philips";
  if (raw.includes("tcl")) return "tcl";
  return raw;
}

export function resolveBrandPointerProfile(
  brand: string | undefined | null,
  requestedMode: UniversalPointerMode = "auto"
): BrandPointerProfile {
  const key = normalizeBrandKey(brand);
  const mode: UniversalPointerMode =
    requestedMode === "cursor" || requestedMode === "swipe" ? requestedMode : "auto";

  // Native cursor support matches the actual protocol adapters:
  // Only LG webOS (SSAP pointer socket) and Android TV / Google TV / Fire TV / Mi TV (ADB HID)
  // provide native cursor control. Samsung Tizen, Sony Bravia IRCC, Roku, TCL, Hisense, Vizio,
  // and Philips operate in authentic Touch Swipe navigation mode over directional keys.
  let nativeTransport: PointerTransport = "universal-dpad-swipe";
  let supportsNativeCursor = false;
  let brandDisplay = "Universal TV";

  switch (key) {
    case "lg":
      nativeTransport = "lg-ssap-pointer";
      supportsNativeCursor = true;
      brandDisplay = "LG webOS";
      break;
    case "androidtv":
      nativeTransport = "adb-virtual-mouse";
      supportsNativeCursor = true;
      brandDisplay = "Android TV";
      break;
    case "firetv":
      nativeTransport = "adb-virtual-mouse";
      supportsNativeCursor = true;
      brandDisplay = "Fire TV";
      break;
    case "mitv":
      nativeTransport = "adb-virtual-mouse";
      supportsNativeCursor = true;
      brandDisplay = "Mi TV";
      break;
    case "samsung":
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = "Samsung Tizen";
      break;
    case "sony":
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = "Sony Bravia";
      break;
    case "roku":
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = "Roku";
      break;
    case "hisense":
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = "Hisense VIDAA";
      break;
    case "vizio":
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = "Vizio SmartCast";
      break;
    case "philips":
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = "Philips";
      break;
    case "tcl":
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = "TCL";
      break;
    default:
      nativeTransport = "universal-dpad-swipe";
      supportsNativeCursor = false;
      brandDisplay = brand ? String(brand).toUpperCase() : "Universal TV";
      break;
  }

  // Non-cursor TVs always use Touch Swipe so the UI never exposes unsupported cursor actions
  if (!supportsNativeCursor || mode === "swipe") {
    return {
      brand: key,
      transport: "universal-dpad-swipe",
      effectiveMode: "swipe",
      supportsNativeCursor,
      label: `${brandDisplay} · Touch Swipe`,
      shortLabel: "Swipe Nav",
      hint: "Swipe to navigate · Tap for OK · Drag right edge for volume",
    };
  }

  // Native cursor mode on genuinely cursor-capable TVs
  const modeSuffix =
    nativeTransport === "lg-ssap-pointer"
      ? "Magic Cursor"
      : "Virtual Mouse";

  return {
    brand: key,
    transport: nativeTransport,
    effectiveMode: "cursor",
    supportsNativeCursor,
    label: `${brandDisplay} · ${modeSuffix}`,
    shortLabel: "Cursor",
    hint: "Glide to move cursor · Tap to click · Drag right edge for volume",
  };
}

export function translatePointerDeltaToSwipe(
  accX: number,
  accY: number,
  dx: number,
  dy: number,
  thresholdPx: number = 38
): SwipeTranslationResult {
  const safeThreshold = Number.isFinite(thresholdPx) && thresholdPx > 4 ? thresholdPx : 38;
  const nextX = (Number.isFinite(accX) ? accX : 0) + (Number.isFinite(dx) ? dx : 0);
  const nextY = (Number.isFinite(accY) ? accY : 0) + (Number.isFinite(dy) ? dy : 0);

  if (Math.abs(nextX) < safeThreshold && Math.abs(nextY) < safeThreshold) {
    return { direction: null, remX: nextX, remY: nextY };
  }

  if (Math.abs(nextX) >= Math.abs(nextY)) {
    const direction = nextX > 0 ? "RIGHT" : "LEFT";
    return { direction, remX: 0, remY: 0 };
  }

  const direction = nextY > 0 ? "DOWN" : "UP";
  return { direction, remX: 0, remY: 0 };
}

export function buildUniversalPointerDispatch(
  brand: string | undefined | null,
  requestedMode: UniversalPointerMode,
  payload: { op?: string; dx?: number; dy?: number; direction?: string },
  pointerX: number,
  pointerY: number
): PointerDispatchAction {
  const profile = resolveBrandPointerProfile(brand, requestedMode);
  const op = String(payload.op || "move").toLowerCase();

  if (op === "back") {
    return {
      transport: profile.transport,
      effectiveMode: profile.effectiveMode,
      bridgeAction: { action: "key", name: "BACK" },
      commandSummary: `${profile.label}: BACK`,
    };
  }

  if (op === "click") {
    return {
      transport: profile.transport,
      effectiveMode: profile.effectiveMode,
      bridgeAction: { action: "key", name: "ENTER" },
      commandSummary:
        profile.effectiveMode === "cursor"
          ? `${profile.label}: CLICK (${Math.round(pointerX)}, ${Math.round(pointerY)})`
          : `${profile.label}: OK / ENTER`,
    };
  }

  if (op === "scroll") {
    const dy = Number(payload.dy ?? 0);
    const keyName = dy >= 0 ? "UP" : "DOWN";
    return {
      transport: profile.transport,
      effectiveMode: profile.effectiveMode,
      bridgeAction: { action: "key", name: keyName },
      commandSummary: `${profile.label}: SCROLL ${keyName}`,
    };
  }

  if (op === "swipe" && payload.direction) {
    const dir = String(payload.direction).toUpperCase();
    return {
      transport: "universal-dpad-swipe",
      effectiveMode: "swipe",
      bridgeAction: { action: "key", name: dir },
      commandSummary: `${profile.label}: SWIPE ${dir}`,
    };
  }

  if (op === "center") {
    return {
      transport: profile.transport,
      effectiveMode: profile.effectiveMode,
      commandSummary: `${profile.label}: CENTER (960, 540)`,
    };
  }

  return {
    transport: profile.transport,
    effectiveMode: profile.effectiveMode,
    commandSummary: `${profile.label}: MOVE (${Math.round(pointerX)}, ${Math.round(pointerY)})`,
  };
}
