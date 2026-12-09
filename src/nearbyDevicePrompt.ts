import type { SignalStrengthInfo, TvConnectionStatus } from './universalBridge.ts';

export interface NearbyDeviceItem {
  ip: string;
  name?: string;
  model?: string;
  brand: string;
  brand_label?: string;
  active?: boolean;
  paired?: boolean;
  requires_encrypted_handshake?: boolean;
  connection_status?: TvConnectionStatus;
  discovery_protocol?: string | null;
  rtt_ms?: number | null;
  heartbeat?: { online: boolean; rtt_ms?: number | null } | null;
  signal_strength?: SignalStrengthInfo;
}

export interface NearbyCandidateSelection {
  candidate: NearbyDeviceItem | null;
  nearbyCount: number;
  candidates: NearbyDeviceItem[];
}

export interface NearbyPromptCopy {
  headline: string;
  subtitle: string;
  ctaLabel: string;
  requiresPairing: boolean;
  signalLabel: string;
}

/**
 * Pure selector that picks the strongest nearby non-active, online, non-dismissed TV
 * to offer to the user on desktop or mobile.
 */
export function pickBestNearbyCandidate(
  devices: NearbyDeviceItem[],
  dismissedIps: Iterable<string> = [],
  activeIp?: string,
): NearbyCandidateSelection {
  const dismissed = new Set(dismissedIps);
  const eligible = devices.filter((d) => {
    if (!d || !d.ip) return false;
    if (d.active || (activeIp && d.ip === activeIp)) return false;
    if (d.heartbeat && d.heartbeat.online === false) return false;
    if (d.signal_strength && d.signal_strength.bars === 0) return false;
    if (dismissed.has(d.ip)) return false;
    return true;
  });

  const ranked = [...eligible].sort((a, b) => {
    const scoreA = a.signal_strength?.score ?? 50;
    const scoreB = b.signal_strength?.score ?? 50;
    if (scoreA !== scoreB) return scoreB - scoreA;

    const discA = a.discovery_protocol ? 1 : 0;
    const discB = b.discovery_protocol ? 1 : 0;
    if (discA !== discB) return discB - discA;

    const pairedA = a.paired ? 1 : 0;
    const pairedB = b.paired ? 1 : 0;
    if (pairedA !== pairedB) return pairedB - pairedA;

    const rttA = a.rtt_ms ?? 9999;
    const rttB = b.rtt_ms ?? 9999;
    if (rttA !== rttB) return rttA - rttB;

    return (a.name || a.ip).localeCompare(b.name || b.ip, undefined, { sensitivity: 'base' });
  });

  return {
    candidate: ranked[0] || null,
    nearbyCount: ranked.length,
    candidates: ranked,
  };
}

export function buildNearbyPromptCopy(
  candidate: NearbyDeviceItem,
  nearbyCount: number,
  platform: 'desktop' | 'mobile' = 'desktop',
): NearbyPromptCopy {
  const displayName = candidate.name || candidate.model || candidate.ip;
  const brand = candidate.brand_label || candidate.brand.toUpperCase();
  const requiresPairing = Boolean(candidate.requires_encrypted_handshake && !candidate.paired);
  const sigScore = candidate.signal_strength?.score;
  const signalLabel =
    typeof sigScore === 'number' && sigScore > 0
      ? `${sigScore}%${candidate.discovery_protocol ? ` · ${candidate.discovery_protocol}` : ''}`
      : candidate.discovery_protocol || 'Wi-Fi LAN';

  const authNote = requiresPairing
    ? 'Encrypted bridge pairing'
    : candidate.paired
      ? 'Paired · Ready'
      : 'Direct LAN';

  const extraCount = nearbyCount > 1 ? ` (+${nearbyCount - 1} more nearby)` : '';
  const headline =
    platform === 'mobile'
      ? `Connect to ${displayName}?`
      : `Connect to nearby ${displayName}?`;

  return {
    headline,
    subtitle: `${brand} · ${candidate.ip} · ${authNote}${extraCount}`,
    ctaLabel: requiresPairing ? 'Pair & Connect' : 'Connect',
    requiresPairing,
    signalLabel,
  };
}
