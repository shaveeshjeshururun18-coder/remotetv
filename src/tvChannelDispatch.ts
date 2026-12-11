import type { BridgeDispatchResult } from './universalBridge.ts';

export interface ChannelDigitDispatchStep {
  digit: string;
  ok: boolean;
  status: string;
  liveAttempted: boolean;
  liveDelivered: boolean;
  summary: string;
  error?: string;
}

export interface ChannelTuneDispatchReport {
  ok: boolean;
  confirmed: boolean;
  status: 'acknowledged' | 'encoded' | 'partial_failure' | 'unsupported' | 'failed';
  channel: string;
  attemptedCount: number;
  succeededCount: number;
  confirmedCount: number;
  encodedCount: number;
  failedCount: number;
  unsupportedCount: number;
  dispatches: ChannelDigitDispatchStep[];
  message: string;
  error?: string;
}

/**
 * Dispatches multi-digit channel tuning sequentially, collecting every digit's
 * real protocol result and reporting partial failures or unsupported responses honestly.
 * Never claims confirmed delivery unless the adapter actually confirmed every digit.
 */
export async function dispatchChannelTuneSequence(params: {
  channelNumber: string;
  brandLabel: string;
  dispatchDigit: (digit: string) => Promise<BridgeDispatchResult>;
  onDigitAccepted?: (digit: string) => void;
}): Promise<ChannelTuneDispatchReport> {
  const digits = String(params.channelNumber || '').replace(/\D/g, '').slice(0, 4);
  const dispatches: ChannelDigitDispatchStep[] = [];

  let succeededCount = 0;
  let confirmedCount = 0;
  let encodedCount = 0;
  let failedCount = 0;
  let unsupportedCount = 0;

  for (const digit of digits) {
    let result: BridgeDispatchResult;
    try {
      result = await params.dispatchDigit(digit);
    } catch (err) {
      result = {
        ok: false,
        status: 'failed',
        brand: params.brandLabel,
        protocol: 'unknown',
        summary: `Failed sending channel digit ${digit}`,
        liveAttempted: true,
        liveDelivered: false,
        liveError: String((err as Error)?.message || err),
      };
    }

    const stepStatus =
      result.status ||
      (!result.ok
        ? 'failed'
        : result.liveDelivered
          ? 'acknowledged'
          : 'encoded');

    const isUnsupported = stepStatus === 'unsupported';
    const isConfirmed = Boolean(result.ok && result.liveDelivered);
    const isSucceeded = Boolean(result.ok && !isUnsupported);

    if (isUnsupported) {
      unsupportedCount += 1;
      failedCount += 1;
    } else if (!isSucceeded) {
      failedCount += 1;
    } else {
      succeededCount += 1;
      if (isConfirmed) {
        confirmedCount += 1;
      } else {
        encodedCount += 1;
      }
      params.onDigitAccepted?.(digit);
    }

    dispatches.push({
      digit,
      ok: isSucceeded,
      status: stepStatus,
      liveAttempted: Boolean(result.liveAttempted),
      liveDelivered: Boolean(result.liveDelivered),
      summary: result.summary,
      ...(result.liveError ? { error: result.liveError } : {}),
    });
  }

  const attemptedCount = digits.length;
  const allSucceeded = attemptedCount > 0 && failedCount === 0 && unsupportedCount === 0;
  const confirmed = allSucceeded && confirmedCount === attemptedCount;

  let status: ChannelTuneDispatchReport['status'];
  if (confirmed) {
    status = 'acknowledged';
  } else if (allSucceeded) {
    status = 'encoded';
  } else if (succeededCount > 0) {
    status = 'partial_failure';
  } else if (unsupportedCount === attemptedCount && attemptedCount > 0) {
    status = 'unsupported';
  } else {
    status = 'failed';
  }

  let message: string;
  let error: string | undefined;
  if (status === 'acknowledged') {
    message = `Confirmed tuning ${params.brandLabel} TV to Channel ${digits} (${confirmedCount}/${attemptedCount} digits delivered).`;
  } else if (status === 'encoded') {
    message = `Prepared channel ${digits} sequence for ${params.brandLabel} TV (${encodedCount}/${attemptedCount} digits encoded; live TV acknowledgement pending).`;
  } else if (status === 'partial_failure') {
    error = `Only ${succeededCount} of ${attemptedCount} digits succeeded for Channel ${digits}.`;
    message = `Partial failure tuning ${params.brandLabel} TV to Channel ${digits}: ${error}`;
  } else if (status === 'unsupported') {
    error = `${params.brandLabel} TV adapter does not support numeric digit tuning.`;
    message = error;
  } else {
    error = `Failed to deliver Channel ${digits} to ${params.brandLabel} TV (${failedCount}/${attemptedCount} digits failed).`;
    message = error;
  }

  return {
    ok: allSucceeded,
    confirmed,
    status,
    channel: digits,
    attemptedCount,
    succeededCount,
    confirmedCount,
    encodedCount,
    failedCount,
    unsupportedCount,
    dispatches,
    message,
    ...(error ? { error } : {}),
  };
}
