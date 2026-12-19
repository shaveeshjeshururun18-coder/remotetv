export type DeliveryStatus =
  | 'acknowledged'
  | 'encoded'
  | 'unsupported'
  | 'timed_out'
  | 'failed';

export type FeedbackTone = 'success' | 'info' | 'warn' | 'error';

export interface CommandResponseInput {
  httpOk: boolean;
  httpStatus?: number;
  payload?: Record<string, unknown>;
  brand?: string;
  action?: string;
  bridge?: {
    status?: string;
    reason?: string;
    brand?: string;
    latency_ms?: number;
    error?: string;
    mode?: string;
    requires_encrypted_handshake?: boolean;
    paired?: boolean;
  };
  networkError?: boolean;
}

export interface CommandFeedbackDecision {
  shouldShow: boolean;
  status: DeliveryStatus;
  tone: FeedbackTone;
  message: string;
  durationMs: number;
  autoOpenPairing: boolean;
}

const HIGH_FREQUENCY_ACTIONS = new Set([
  'vol_up',
  'vol_down',
  'volume_set',
  'set_volume',
  'mouse_move',
  'move',
]);

const BRAND_DISPLAY_NAMES: Record<string, string> = {
  lg: 'LG webOS',
  samsung: 'Samsung Tizen',
  roku: 'Roku',
  sony: 'Sony Bravia',
  androidtv: 'Android TV',
  firetv: 'Fire TV',
  mitv: 'Mi TV',
  hisense: 'Hisense VIDAA',
  vizio: 'Vizio SmartCast',
  philips: 'Philips',
  tcl: 'TCL',
};

export function formatBrandLabel(brand: string | undefined | null): string {
  const key = String(brand || '').trim().toLowerCase();
  if (!key) return 'TV';
  return BRAND_DISPLAY_NAMES[key] || brand!.trim();
}

export function isHighFrequencyAction(action: string | undefined | null): boolean {
  const key = String(action || '').trim().toLowerCase();
  return HIGH_FREQUENCY_ACTIONS.has(key);
}

/**
 * Computes honest per-tap feedback from any TV protocol adapter response.
 * Never fabricates success: distinguishes live ACK, preview/encoded,
 * brand-unsupported operations, timeouts, pairing prompts, and hard errors.
 */
export function classifyCommandFeedback(input: CommandResponseInput): CommandFeedbackDecision {
  const brandLabel = formatBrandLabel(input.bridge?.brand || input.brand);
  const action = String(input.action || input.payload?.action || '').trim().toLowerCase();
  const isContinuous = isHighFrequencyAction(action);

  if (input.networkError) {
    return {
      shouldShow: true,
      status: 'failed',
      tone: 'error',
      message: `Can't reach ${brandLabel} — check Wi-Fi or tap Reconnect`,
      durationMs: 3200,
      autoOpenPairing: false,
    };
  }

  if (!input.httpOk) {
    const statusText = input.httpStatus === 401 || input.httpStatus === 403
      ? `${brandLabel} blocked this command (${input.httpStatus})`
      : `${brandLabel} rejected command${input.httpStatus ? ` (${input.httpStatus})` : ''}`;
    return {
      shouldShow: true,
      status: 'failed',
      tone: 'error',
      message: statusText,
      durationMs: 3200,
      autoOpenPairing: false,
    };
  }

  const bridgeStatus = String(input.bridge?.status || '').trim().toLowerCase();
  const reason = String(input.bridge?.reason || input.bridge?.error || '').trim();

  if (input.bridge?.requires_encrypted_handshake && input.bridge.paired === false) {
    return {
      shouldShow: true,
      status: 'failed',
      tone: 'warn',
      message: `${brandLabel} needs pairing before sending commands`,
      durationMs: 3600,
      autoOpenPairing: true,
    };
  }

  if (bridgeStatus === 'unsupported') {
    return {
      shouldShow: true,
      status: 'unsupported',
      tone: 'warn',
      message: reason || `Not supported on ${brandLabel}`,
      durationMs: 2800,
      autoOpenPairing: false,
    };
  }

  if (bridgeStatus === 'timed_out' || bridgeStatus === 'timeout') {
    return {
      shouldShow: true,
      status: 'timed_out',
      tone: 'error',
      message: reason || `${brandLabel} timed out — check TV power or Wi-Fi`,
      durationMs: 3200,
      autoOpenPairing: false,
    };
  }

  if (bridgeStatus === 'failed' || bridgeStatus === 'error') {
    return {
      shouldShow: true,
      status: 'failed',
      tone: 'error',
      message: reason || `${brandLabel} failed to receive command`,
      durationMs: 3200,
      autoOpenPairing: false,
    };
  }

  if (bridgeStatus === 'encoded') {
    return {
      shouldShow: !isContinuous,
      status: 'encoded',
      tone: 'info',
      message: `Preview mode · encoded for ${brandLabel}`,
      durationMs: 1400,
      autoOpenPairing: false,
    };
  }

  if (bridgeStatus === 'acknowledged') {
    const latency = typeof input.bridge?.latency_ms === 'number' && Number.isFinite(input.bridge.latency_ms)
      ? ` · ${Math.max(1, Math.round(input.bridge.latency_ms))}ms`
      : '';
    return {
      shouldShow: !isContinuous,
      status: 'acknowledged',
      tone: 'success',
      message: `Sent to ${brandLabel}${latency}`,
      durationMs: 1200,
      autoOpenPairing: false,
    };
  }

  // Fallback when bridge object is absent (local state updated cleanly)
  return {
    shouldShow: false,
    status: 'encoded',
    tone: 'info',
    message: `Updated for ${brandLabel}`,
    durationMs: 1100,
    autoOpenPairing: false,
  };
}
