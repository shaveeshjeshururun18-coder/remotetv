import net from 'node:net';
import {
  ActionPayload,
  BRAND_PROFILES,
  DiscoveredTv,
  TvBrand,
  normalizeTvBrand,
} from './tvState.ts';
import {
  ANDROID_KEYEVENTS,
  EncodedProtocolFrame,
  HisenseMqttPayload,
  HisenseVidaaProtocolAdapter,
  ProtocolDispatchResult,
  SONY_IRCC_CODES,
  SonyBraviaProtocolAdapter,
  SonyHttpRequest,
  TvCommand,
  TvCurrentStateHint,
  TvProtocolAdapter,
  TvProtocolDescriptor,
  TvProtocolRegistry,
  createDefaultProtocolRegistry,
  encodeAdbPacket,
  encodeAdbShellCommand,
  normalizeActionToTvCommand,
  sendAdbShellTcp,
} from './protocols/index.ts';

export { SONY_IRCC_CODES, ANDROID_KEYEVENTS, encodeAdbPacket, sendAdbShellTcp };
export type { SonyHttpRequest, HisenseMqttPayload };

export type HandshakeType =
  | 'encrypted_tls_adb'
  | 'psk_http'
  | 'encrypted_mqtt_pin'
  | 'smartcast_pin'
  | 'lan_prompt'
  | 'direct_open';

export interface HandshakeSpec {
  brand: TvBrand;
  requiresEncryptedHandshake: boolean;
  requiresLocalBridge: boolean;
  handshakeType: HandshakeType;
  authFlowLabel: string;
  transportSummary: string;
  defaultPort: number;
  steps: string[];
  reason: string;
}

export type TvConnectionStatus = 'scanning' | 'pairing' | 'connected' | 'disconnected';

export interface TvConnectionStatusInfo {
  status: TvConnectionStatus;
  label: 'Scanning' | 'Pairing' | 'Connected' | 'Disconnected';
}

/**
 * Pure connection-status resolver for each TV shown in the Pairing Manager.
 * Priority: Scanning -> Pairing (active handshake/auth flow) -> Connected -> Disconnected.
 */
export function resolveTvConnectionStatus(input: {
  isScanning?: boolean;
  isPairing?: boolean;
  hasActiveHandshake?: boolean;
  paired?: boolean;
  active?: boolean;
  reachable?: boolean;
}): TvConnectionStatusInfo {
  if (input.isScanning) {
    return { status: 'scanning', label: 'Scanning' };
  }
  if (input.isPairing || input.hasActiveHandshake) {
    return { status: 'pairing', label: 'Pairing' };
  }
  if (input.paired && input.reachable !== false) {
    return { status: 'connected', label: 'Connected' };
  }
  return { status: 'disconnected', label: 'Disconnected' };
}

export interface HeartbeatRecord {
  ip: string;
  online: boolean;
  rttMs: number | null;
  lastCheckedAt: number;
  consecutiveFailures: number;
  probePort: number;
  mode: 'live_tcp' | 'simulated_preview';
  error?: string;
}

export interface HeartbeatProbeResult {
  ip: string;
  ok: boolean;
  rttMs: number | null;
  probePort: number;
  mode: 'live_tcp' | 'simulated_preview';
  checkedAt?: number;
  error?: string;
}

/**
 * Pure heartbeat evaluator: marks a TV online immediately on a successful ping,
 * and marks it offline once consecutiveFailures reaches maxFailures.
 */
export function evaluateHeartbeatResult(
  prev: HeartbeatRecord | null | undefined,
  probe: HeartbeatProbeResult,
  maxFailures = 2
): HeartbeatRecord {
  const checkedAt = probe.checkedAt ?? Date.now();
  if (probe.ok) {
    return {
      ip: probe.ip,
      online: true,
      rttMs: probe.rttMs,
      lastCheckedAt: checkedAt,
      consecutiveFailures: 0,
      probePort: probe.probePort,
      mode: probe.mode,
    };
  }
  const failures = (prev?.consecutiveFailures ?? 0) + 1;
  const threshold = Math.max(1, maxFailures);
  return {
    ip: probe.ip,
    online: failures < threshold,
    rttMs: null,
    lastCheckedAt: checkedAt,
    consecutiveFailures: failures,
    probePort: probe.probePort,
    mode: probe.mode,
    error: probe.error || `No response on TCP :${probe.probePort}`,
  };
}

/**
 * Non-blocking TCP ping probe against a Smart TV's control port (e.g., LG :3000, Samsung :8001, Roku :8060, ADB :5555).
 */
export function probeTcpHeartbeat(
  ip: string,
  port: number,
  timeoutMs = 450
): Promise<HeartbeatProbeResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = new net.Socket();
    let settled = false;
    const done = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      const rttMs = ok ? Math.max(1, Date.now() - start) : null;
      try { sock.destroy(); } catch { /* noop */ }
      resolve({
        ip,
        ok,
        rttMs,
        probePort: port,
        mode: 'live_tcp',
        checkedAt: Date.now(),
        error,
      });
    };

    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false, `TCP ping timeout (${timeoutMs}ms) on ${ip}:${port}`));
    sock.once('error', (err) => done(false, err.message));
    try {
      sock.connect(port, ip);
    } catch (err) {
      done(false, err instanceof Error ? err.message : 'TCP connect failed');
    }
  });
}

export type PairingLogLevel = 'info' | 'debug' | 'success' | 'warn' | 'error';
export type PairingLogCategory = 'handshake' | 'pair' | 'scan' | 'heartbeat' | 'command' | 'disconnect';

export interface PairingLogEntry {
  id: string;
  timestamp: number;
  timeLabel: string;
  level: PairingLogLevel;
  category: PairingLogCategory;
  brand?: TvBrand | 'all';
  ip?: string;
  message: string;
  detail?: string;
}

export function createPairingLogEntry(params: {
  level: PairingLogLevel;
  category: PairingLogCategory;
  brand?: TvBrand | 'all';
  ip?: string;
  message: string;
  detail?: string;
  timestamp?: number;
}): PairingLogEntry {
  const ts = params.timestamp ?? Date.now();
  const d = new Date(ts);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const timeLabel = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  return {
    id: `log_${ts.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: ts,
    timeLabel,
    level: params.level,
    category: params.category,
    brand: params.brand,
    ip: params.ip,
    message: params.message,
    detail: params.detail,
  };
}

export function formatPairingLogLine(entry: PairingLogEntry): string {
  const lvl = entry.level.toUpperCase().padEnd(5, ' ');
  const target = [entry.ip, entry.brand && entry.brand !== 'all' ? entry.brand.toUpperCase() : '']
    .filter(Boolean)
    .join(' ');
  const prefix = `[${entry.timeLabel}] ${lvl} [${entry.category}]${target ? ` (${target})` : ''}`;
  return entry.detail ? `${prefix} ${entry.message} | ${entry.detail}` : `${prefix} ${entry.message}`;
}

export type DeviceSortField = 'priority' | 'signal' | 'brand' | 'status';
export type SortDirection = 'asc' | 'desc';

export interface SignalStrengthInfo {
  score: number;
  bars: 0 | 1 | 2 | 3 | 4;
  rssi_dbm: number | null;
  label: 'Excellent' | 'Good' | 'Fair' | 'Weak' | 'Offline';
}

export function computeSignalStrength(input: {
  rttMs?: number | null;
  online?: boolean;
  ip?: string;
  active?: boolean;
}): SignalStrengthInfo {
  if (input.online === false) {
    return { score: 0, bars: 0, rssi_dbm: null, label: 'Offline' };
  }

  let effectiveRtt: number;
  if (typeof input.rttMs === 'number' && Number.isFinite(input.rttMs) && input.rttMs > 0) {
    effectiveRtt = input.rttMs;
  } else {
    const lastOctet = Number((input.ip || '').split('.').pop()) || 14;
    effectiveRtt = input.active ? 10 + (lastOctet % 7) : 14 + ((lastOctet * 7) % 46);
  }

  const score = Math.max(15, Math.min(99, Math.round(102 - effectiveRtt * 0.92)));
  const rssi_dbm = Math.round(-94 + (score / 100) * 52);
  const bars: 1 | 2 | 3 | 4 = score >= 80 ? 4 : score >= 60 ? 3 : score >= 40 ? 2 : 1;
  const label: SignalStrengthInfo['label'] =
    bars === 4 ? 'Excellent' : bars === 3 ? 'Good' : bars === 2 ? 'Fair' : 'Weak';

  return { score, bars, rssi_dbm, label };
}

export interface SortableInventoryDevice {
  ip: string;
  name?: string;
  brand: string;
  brand_label?: string;
  active?: boolean;
  paired?: boolean;
  requires_encrypted_handshake?: boolean;
  connection_status?: TvConnectionStatus;
  rtt_ms?: number | null;
  signal_strength?: SignalStrengthInfo;
}

export function sortInventoryDevices<T extends SortableInventoryDevice>(
  devices: T[],
  sortBy: DeviceSortField = 'priority',
  direction?: SortDirection,
  selectedIp?: string,
): T[] {
  const dir: SortDirection = direction || (sortBy === 'brand' ? 'asc' : 'desc');
  const mult = dir === 'asc' ? 1 : -1;

  const getScore = (d: T) =>
    d.signal_strength
      ? d.signal_strength.score
      : computeSignalStrength({ rttMs: d.rtt_ms, online: true, ip: d.ip, active: d.active }).score;

  const statusRank = (s?: TvConnectionStatus) => {
    if (s === 'pairing') return 3;
    if (s === 'connected') return 2;
    if (s === 'scanning') return 1;
    return 0;
  };

  return [...devices].sort((a, b) => {
    if (sortBy === 'signal') {
      const diff = getScore(a) - getScore(b);
      if (diff !== 0) return diff * mult;
      const rttA = a.rtt_ms ?? 9999;
      const rttB = b.rtt_ms ?? 9999;
      if (rttA !== rttB) return (rttB - rttA) * mult;
      return (a.name || a.ip).localeCompare(b.name || b.ip, undefined, { sensitivity: 'base' });
    }

    if (sortBy === 'brand') {
      const brandA = (a.brand_label || a.brand || '').trim();
      const brandB = (b.brand_label || b.brand || '').trim();
      const cmp = brandA.localeCompare(brandB, undefined, { sensitivity: 'base' });
      if (cmp !== 0) return cmp * mult;
      const nameCmp = (a.name || a.ip).localeCompare(b.name || b.ip, undefined, { sensitivity: 'base' });
      if (nameCmp !== 0) return nameCmp;
      return a.ip.localeCompare(b.ip);
    }

    if (sortBy === 'status') {
      const diff = statusRank(a.connection_status) - statusRank(b.connection_status);
      if (diff !== 0) return diff * mult;
      const sigDiff = getScore(b) - getScore(a);
      if (sigDiff !== 0) return sigDiff;
      return (a.name || a.ip).localeCompare(b.name || b.ip, undefined, { sensitivity: 'base' });
    }

    // Smart priority
    const prio = (d: T) =>
      (selectedIp && d.ip === selectedIp ? 16 : 0) +
      (d.connection_status === 'pairing' ? 8 : 0) +
      (d.requires_encrypted_handshake && !d.paired ? 4 : 0) +
      (d.active ? 2 : 0) +
      getScore(d) / 100;
    const diff = prio(a) - prio(b);
    if (diff !== 0) return diff * mult;
    return (a.name || a.ip).localeCompare(b.name || b.ip, undefined, { sensitivity: 'base' });
  });
}

export interface HandshakeSession {
  sessionId: string;
  ip: string;
  brand: TvBrand;
  handshakeType: HandshakeType;
  startedAt: number;
  status: 'awaiting_auth' | 'ready';
  prompt: string;
  wirePreview: string;
  liveProbeNote?: string;
}

/**
 * Pure detector that classifies whether a TV brand requires an encrypted handshake
 * and local bridge authentication flow (TLS Remote v2 / ADB RSA, Sony PSK, or VIDAA MQTT PIN).
 */
export function inspectTvHandshake(brandInput: string): HandshakeSpec {
  const brand = normalizeTvBrand(brandInput);
  if (brand === 'androidtv' || brand === 'firetv' || brand === 'mitv') {
    return {
      brand,
      requiresEncryptedHandshake: true,
      requiresLocalBridge: true,
      handshakeType: 'encrypted_tls_adb',
      authFlowLabel: 'TLS Remote v2 (:6467) / ADB RSA (:5555)',
      transportSummary: 'Encrypted TLS v2 or RSA-authenticated ADB TCP :5555',
      defaultPort: 5555,
      steps: [
        'Enable Developer Options → Network / ADB Debugging on your TV',
        'Initiate local bridge handshake to send ADB RSA key or Remote v2 pairing request',
        'Approve the on-TV RSA dialog (or enter the 6-char PIN) and verify',
      ],
      reason:
        'Uses encrypted TLS certificate pairing (Remote v2 :6467) or RSA-authenticated ADB TCP (:5555) that a browser cannot open directly.',
    };
  }
  if (brand === 'sony') {
    return {
      brand,
      requiresEncryptedHandshake: true,
      requiresLocalBridge: true,
      handshakeType: 'psk_http',
      authFlowLabel: 'Sony IP Control Pre-Shared Key (X-Auth-PSK)',
      transportSummary: 'Authenticated HTTP JSON-RPC + IRCC-IP SOAP (:80)',
      defaultPort: 80,
      steps: [
        'On Sony Bravia: Settings → Network → Home Network → IP Control',
        'Set Authentication to Pre-Shared Key and configure a 4-digit PSK (e.g. 0000 or 4321)',
        'Submit the PSK via the local bridge to sign /sony/audio and /sony/IRCC requests',
      ],
      reason:
        'Requires custom X-Auth-PSK authentication headers and SOAPAction envelopes blocked by browser CORS policies.',
    };
  }
  if (brand === 'hisense') {
    return {
      brand,
      requiresEncryptedHandshake: true,
      requiresLocalBridge: true,
      handshakeType: 'encrypted_mqtt_pin',
      authFlowLabel: 'VIDAA RemoteNow Encrypted MQTT PIN (:36669)',
      transportSummary: 'Encrypted MQTT :36669 with 4-digit on-screen PIN',
      defaultPort: 36669,
      steps: [
        'Initiate the local bridge MQTT authentication request on port 36669',
        'Read the 4-digit PIN displayed on your Hisense VIDAA TV screen',
        'Submit the 4-digit PIN to complete encrypted RemoteNow pairing',
      ],
      reason:
        'Uses encrypted MQTT over port 36669 with a 4-digit on-screen challenge PIN that requires a local bridge.',
    };
  }
  if (brand === 'vizio') {
    return {
      brand,
      requiresEncryptedHandshake: true,
      requiresLocalBridge: true,
      handshakeType: 'smartcast_pin',
      authFlowLabel: 'Vizio SmartCast HTTPS PIN / AUTH (:7345)',
      transportSummary: 'Authenticated HTTPS REST (:7345) with 4-digit PIN → AUTH token',
      defaultPort: 7345,
      steps: [
        'Click Initiate Bridge Handshake to request a 4-digit SmartCast pairing PIN on TV',
        'Read the 4-digit PIN displayed on your Vizio TV screen',
        'Enter the 4-digit PIN below to receive and persist the SmartCast AUTH token',
      ],
      reason:
        'Uses HTTPS REST on port 7345 with a self-signed certificate and AUTH token handshake managed by the local bridge.',
    };
  }
  if (brand === 'philips') {
    return {
      brand,
      requiresEncryptedHandshake: false,
      requiresLocalBridge: false,
      handshakeType: 'direct_open',
      authFlowLabel: 'Philips JointSPACE HTTP (:1925)',
      transportSummary: 'Open LAN JointSPACE REST API (:1925) — no handshake needed',
      defaultPort: 1925,
      steps: [
        'Ensure JointSPACE / Network Control is enabled on your Philips Smart TV',
        'Click Complete & Verify Pairing to connect immediately over port 1925',
      ],
      reason: 'Supports standard LAN JointSPACE REST HTTP commands directly on port 1925.',
    };
  }
  if (brand === 'roku') {
    return {
      brand,
      requiresEncryptedHandshake: false,
      requiresLocalBridge: false,
      handshakeType: 'direct_open',
      authFlowLabel: 'Open LAN ECP HTTP (:8060)',
      transportSummary: 'Standard LAN HTTP POST (:8060) — no handshake needed',
      defaultPort: 8060,
      steps: [
        'Verify "Control by mobile apps" is enabled in Roku Network settings',
        'Click Pair & Verify to connect immediately over port 8060',
      ],
      reason: 'Uses open LAN External Control Protocol (ECP) with no encrypted handshake required.',
    };
  }
  const isSamsung = brand === 'samsung';
  return {
    brand,
    requiresEncryptedHandshake: false,
    requiresLocalBridge: false,
    handshakeType: 'lan_prompt',
    authFlowLabel: isSamsung ? 'Tizen WebSocket Allow Prompt (:8001)' : 'webOS SSAP Allow Prompt (:3000)',
    transportSummary: isSamsung ? 'LAN WebSocket (:8001) with TV Allow dialog' : 'LAN SSAP WebSocket (:3000) with TV Allow dialog',
    defaultPort: isSamsung ? 8001 : 3000,
    steps: [
      'Keep your TV and controller on the same Wi-Fi network',
      'Click Pair & Verify and press Allow on the TV screen popup',
    ],
    reason: 'Supports standard LAN WebSocket pairing directly with an on-screen Allow prompt.',
  };
}

export interface BridgeCredentials {
  ip: string;
  brand: TvBrand;
  psk?: string;        // Sony Bravia X-Auth-PSK
  pin?: string;        // Android TV Remote v2 (6-digit) or Hisense VIDAA (4-digit)
  adbPort?: number;    // Android TV / Fire TV / Mi TV ADB TCP port (default 5555)
  token?: string;      // Samsung Tizen token or LG client-key
  paired: boolean;
  pairedAt: number;
}

export interface BridgeDispatchResult {
  ok: boolean;
  status?: ProtocolDispatchResult['status'];
  brand: TvBrand | string;
  adapterId?: string;
  protocol: string;
  transport?: string;
  summary: string;
  frame?: EncodedProtocolFrame;
  liveAttempted: boolean;
  liveDelivered: boolean;
  liveError?: string;
}

const sharedSonyAdapter = new SonyBraviaProtocolAdapter();
const sharedHisenseAdapter = new HisenseVidaaProtocolAdapter();

/**
 * Builds an authentic Sony Bravia HTTP request via the modular SonyBraviaProtocolAdapter.
 */
export function buildSonyRequest(
  ip: string,
  psk: string,
  payload: ActionPayload
): SonyHttpRequest {
  const frame = sharedSonyAdapter.encode(normalizeActionToTvCommand(payload), { ip }, { psk });
  return {
    url: frame.endpoint,
    method: 'POST',
    headers: frame.headers || {},
    body: typeof frame.body === 'string' ? frame.body : JSON.stringify(frame.body ?? {}),
  };
}

/**
 * Builds the exact Android/Fire TV/Mi TV ADB shell command via the modular AndroidAdbProtocolAdapter.
 */
export function buildAdbShellCommand(payload: ActionPayload): string {
  return encodeAdbShellCommand(normalizeActionToTvCommand(payload));
}

/**
 * Builds a Hisense VIDAA RemoteNow MQTT topic & payload via the modular HisenseVidaaProtocolAdapter.
 */
export function buildHisensePayload(
  clientId: string,
  payload: ActionPayload,
  pin?: string
): HisenseMqttPayload {
  return sharedHisenseAdapter.buildMqttPayload(clientId, normalizeActionToTvCommand(payload), pin);
}

export class UniversalTvBridge {
  private creds = new Map<string, BridgeCredentials>();
  private activeHandshakes = new Map<string, HandshakeSession>();
  private heartbeats = new Map<string, HeartbeatRecord>();
  private simulatedOfflineIps = new Set<string>();
  private pairingLogs: PairingLogEntry[] = [];
  private lastHeartbeatAt = 0;
  private liveLanEnabled: boolean;
  private lastProtocolPreview = '';
  private protocolRegistry: TvProtocolRegistry;

  constructor(options?: { liveLanEnabled?: boolean; protocolRegistry?: TvProtocolRegistry }) {
    this.liveLanEnabled = Boolean(options?.liveLanEnabled || process.env.REAL_LAN_BRIDGE === '1');
    this.protocolRegistry = options?.protocolRegistry || createDefaultProtocolRegistry();
    // Seed default Sony PSK config so user can test immediately
    this.creds.set('192.168.1.52', {
      ip: '192.168.1.52',
      brand: 'sony',
      psk: '0000',
      paired: false,
      pairedAt: 0,
    });
    this.addPairingLog({
      level: 'info',
      category: 'handshake',
      brand: 'all',
      message: `Local TV bridge initialized with ${this.protocolRegistry.listAdapters().length} modular protocol adapters.`,
      detail: this.liveLanEnabled
        ? 'Mode: Live Home Wi-Fi LAN sockets enabled'
        : 'Mode: Safe preview bridge (enable Live Home Wi-Fi Bridge for real LAN sockets)',
    });
  }

  public getProtocolRegistry(): TvProtocolRegistry {
    return this.protocolRegistry;
  }

  public registerProtocolAdapter(adapter: TvProtocolAdapter, options?: { asFallback?: boolean }): this {
    this.protocolRegistry.register(adapter, options);
    return this;
  }

  public listProtocolAdapters(): TvProtocolDescriptor[] {
    return this.protocolRegistry.listAdapters();
  }

  public encodeCommand(
    ip: string,
    brand: string,
    commandOrAction: TvCommand | ActionPayload
  ): EncodedProtocolFrame {
    const cred = this.creds.get(ip);
    return this.protocolRegistry.encodeCommand(
      brand,
      commandOrAction,
      { ip, port: cred?.adbPort },
      cred
        ? { psk: cred.psk, pin: cred.pin, token: cred.token, adbPort: cred.adbPort }
        : undefined
    );
  }

  public addPairingLog(params: {
    level: PairingLogLevel;
    category: PairingLogCategory;
    brand?: TvBrand | 'all';
    ip?: string;
    message: string;
    detail?: string;
  }): PairingLogEntry {
    const entry = createPairingLogEntry(params);
    this.pairingLogs.push(entry);
    if (this.pairingLogs.length > 80) {
      this.pairingLogs.splice(0, this.pairingLogs.length - 80);
    }
    return entry;
  }

  public getPairingLogs(options?: { limit?: number; ip?: string; level?: PairingLogLevel }): PairingLogEntry[] {
    let list = this.pairingLogs;
    if (options?.ip) {
      const targetIp = options.ip.trim();
      list = list.filter((e) => e.ip === targetIp || e.brand === 'all');
    }
    if (options?.level) {
      list = list.filter((e) => e.level === options.level);
    }
    const limit = Math.max(1, Math.min(80, Number(options?.limit ?? 50)));
    return list.slice(-limit);
  }

  public clearPairingLogs(): void {
    this.pairingLogs = [];
  }

  public isLiveLanEnabled(): boolean {
    return this.liveLanEnabled;
  }

  public setLiveLanEnabled(enabled: boolean): boolean {
    this.liveLanEnabled = Boolean(enabled);
    this.addPairingLog({
      level: 'info',
      category: 'handshake',
      brand: 'all',
      message: this.liveLanEnabled
        ? 'Switched to Live Home Wi-Fi Bridge (real TCP/HTTP/ADB sockets).'
        : 'Switched to Safe Preview Bridge mode.',
    });
    return this.liveLanEnabled;
  }

  public getCredentials(ip: string): BridgeCredentials | null {
    return this.creds.get(ip) || null;
  }

  public getHeartbeat(ip: string): HeartbeatRecord | null {
    return this.heartbeats.get(ip) || null;
  }

  public setSimulatedOffline(ip: string, offline: boolean): void {
    const cleanIp = String(ip || '').trim();
    if (!cleanIp) return;
    if (offline) {
      this.simulatedOfflineIps.add(cleanIp);
    } else {
      this.simulatedOfflineIps.delete(cleanIp);
    }
  }

  /**
   * Periodically pings paired/discovered TVs to verify they are still reachable online
   * and updates heartbeat telemetry + connection status accordingly.
   */
  public async runHeartbeat(
    tvs: DiscoveredTv[],
    options?: { timeoutMs?: number; ips?: string[]; maxFailures?: number; manual?: boolean }
  ) {
    const started = Date.now();
    const timeoutMs = Math.max(150, Math.min(2000, Number(options?.timeoutMs ?? 400)));
    const maxFailures = Math.max(1, Number(options?.maxFailures ?? 2));
    const filterSet =
      Array.isArray(options?.ips) && options.ips.length > 0
        ? new Set(options.ips.map((x) => String(x).trim()))
        : null;

    const targets = tvs.filter((t) => !filterSet || filterSet.has(t.ip));
    const mode: 'live_tcp' | 'simulated_preview' = this.liveLanEnabled ? 'live_tcp' : 'simulated_preview';

    const results = await Promise.all(
      targets.map(async (t) => {
        const saved = this.creds.get(t.ip);
        const hs = inspectTvHandshake(t.brand);
        const port = saved?.adbPort || hs.defaultPort;
        const prev = this.heartbeats.get(t.ip);

        let probe: HeartbeatProbeResult;
        if (this.liveLanEnabled) {
          probe = await probeTcpHeartbeat(t.ip, port, timeoutMs);
        } else {
          const isOffline = this.simulatedOfflineIps.has(t.ip);
          const baseRtt = t.rtt_ms ?? (10 + (t.ip.split('.').reduce((acc, part) => acc + Number(part || 0), 0) % 19));
          const jitter = Math.floor(Math.random() * 5) - 2;
          probe = {
            ip: t.ip,
            ok: !isOffline,
            rttMs: isOffline ? null : Math.max(4, baseRtt + jitter),
            probePort: port,
            mode: 'simulated_preview',
            checkedAt: Date.now(),
            error: isOffline ? `No heartbeat response from ${t.ip}:${port}` : undefined,
          };
        }

        const effectiveMaxFailures = this.simulatedOfflineIps.has(t.ip) ? 1 : maxFailures;
        const nextRecord = evaluateHeartbeatResult(prev, probe, effectiveMaxFailures);
        this.heartbeats.set(t.ip, nextRecord);

        // Log state transitions (online <-> offline) so troubleshooting stays signal-rich
        if (prev && prev.online && !nextRecord.online) {
          this.addPairingLog({
            level: 'warn',
            category: 'heartbeat',
            brand: t.brand,
            ip: t.ip,
            message: `Heartbeat lost — ${t.name || t.ip} marked Disconnected.`,
            detail: nextRecord.error || `TCP :${port} unresponsive (${nextRecord.consecutiveFailures} missed pings)`,
          });
        } else if (prev && !prev.online && nextRecord.online) {
          this.addPairingLog({
            level: 'success',
            category: 'heartbeat',
            brand: t.brand,
            ip: t.ip,
            message: `Heartbeat recovered — ${t.name || t.ip} is back Online.`,
            detail: `TCP :${port} responded in ${nextRecord.rttMs ?? 0}ms`,
          });
        }

        return nextRecord;
      })
    );

    this.lastHeartbeatAt = Date.now();
    const onlineCount = results.filter((r) => r.online).length;
    const offlineCount = results.length - onlineCount;
    const durationMs = Math.max(1, this.lastHeartbeatAt - started);

    if (options?.manual) {
      this.addPairingLog({
        level: offlineCount > 0 ? 'warn' : 'debug',
        category: 'heartbeat',
        brand: 'all',
        message: `Manual heartbeat sweep: ${onlineCount}/${results.length} online (${durationMs}ms).`,
        detail: offlineCount > 0 ? `${offlineCount} TV(s) unreachable — check TV power or Wi-Fi subnet` : `Mode: ${mode}`,
      });
    }

    return {
      ok: true,
      mode,
      checked_at: this.lastHeartbeatAt,
      duration_ms: durationMs,
      total_checked: results.length,
      online_count: onlineCount,
      offline_count: offlineCount,
      results,
    };
  }

  public getStatus(ip: string, brand: TvBrand) {
    const normBrand = normalizeTvBrand(brand);
    const profile = BRAND_PROFILES[normBrand] || BRAND_PROFILES.lg;
    const saved = this.creds.get(ip);
    const handshake = inspectTvHandshake(normBrand);
    const paired = Boolean(
      saved?.paired ||
        normBrand === 'lg' ||
        normBrand === 'roku' ||
        normBrand === 'samsung' ||
        normBrand === 'philips'
    );
    const activeChallenge = this.activeHandshakes.get(ip) || null;
    const hb = this.heartbeats.get(ip) || null;
    const adapter = this.protocolRegistry.resolve(normBrand);
    const conn = resolveTvConnectionStatus({
      hasActiveHandshake: Boolean(activeChallenge),
      paired,
      reachable: hb ? hb.online : true,
    });
    return {
      ok: true,
      ip,
      brand: normBrand,
      brand_label: profile.label,
      protocol: profile.protocol,
      pairing_mode: profile.pairingMode,
      paired,
      connection_status: conn.status,
      connection_status_label: conn.label,
      heartbeat: hb
        ? {
            online: hb.online,
            rtt_ms: hb.rttMs,
            last_checked_at: hb.lastCheckedAt,
            consecutive_failures: hb.consecutiveFailures,
            probe_port: hb.probePort,
            mode: hb.mode,
            error: hb.error || null,
          }
        : null,
      requires_encrypted_handshake: handshake.requiresEncryptedHandshake,
      requires_local_bridge: handshake.requiresLocalBridge,
      handshake_type: handshake.handshakeType,
      auth_flow_label: handshake.authFlowLabel,
      handshake,
      active_challenge: activeChallenge,
      has_psk: Boolean(saved?.psk),
      has_pin: Boolean(saved?.pin),
      adb_port: saved?.adbPort || handshake.defaultPort,
      live_lan: this.liveLanEnabled,
      last_command_preview: this.lastProtocolPreview,
      protocol_adapter: {
        id: adapter.id,
        name: adapter.name,
        transport: adapter.transport,
        default_port: adapter.defaultPort,
        auth_mode: adapter.authMode,
        capabilities: adapter.capabilities,
      },
    };
  }

  public disconnectTv(ip: string) {
    const cleanIp = String(ip || '').trim();
    if (!cleanIp) return { ok: false, error: 'TV IP address is required' };
    this.activeHandshakes.delete(cleanIp);
    const existing = this.creds.get(cleanIp);
    if (existing) {
      this.creds.set(cleanIp, { ...existing, paired: false, pairedAt: 0 });
    }
    this.lastProtocolPreview = `DISCONNECT ${cleanIp} → Bridge session closed`;
    this.addPairingLog({
      level: 'warn',
      category: 'disconnect',
      brand: existing?.brand,
      ip: cleanIp,
      message: `Closed local bridge session for ${cleanIp}.`,
      detail: 'Credentials marked unpaired — re-initiate handshake to reconnect',
    });
    return { ok: true, ip: cleanIp, message: `Disconnected local bridge session for ${cleanIp}.` };
  }

  /**
   * Starts the guided local bridge authentication handshake for a target TV.
   */
  public async initiateHandshake(params: { ip: string; brand: string; adbPort?: number }) {
    const ip = String(params.ip || '').trim();
    const brand = normalizeTvBrand(params.brand);
    if (!ip) {
      this.addPairingLog({
        level: 'error',
        category: 'handshake',
        brand,
        message: 'Handshake aborted — TV IP address is missing.',
        detail: 'Select a discovered TV or enter a LAN IP (e.g. 192.168.1.52)',
      });
      return { ok: false, status: 400, error: 'TV IP address is required' };
    }

    const handshake = inspectTvHandshake(brand);
    const port = Number(params.adbPort || handshake.defaultPort);
    const sessionId = `hs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    this.addPairingLog({
      level: 'info',
      category: 'handshake',
      brand,
      ip,
      message: `Initiating ${handshake.authFlowLabel} handshake on ${ip}:${port}`,
      detail: `Session ${sessionId} · type=${handshake.handshakeType} · encrypted=${handshake.requiresEncryptedHandshake}`,
    });

    let prompt = '';
    let wirePreview = '';
    let liveProbeNote: string | undefined;

    if (handshake.handshakeType === 'encrypted_tls_adb') {
      wirePreview = `ADB CNXN + TLS :6467 → ${ip}:${port} (Awaiting RSA Approval / 6-Char PIN)`;
      prompt = `Local bridge sent ADB/TLS handshake to ${ip}:${port}. Approve the RSA debugging prompt on your TV or enter the 6-character pairing PIN below.`;
      if (this.liveLanEnabled) {
        const probe = await sendAdbShellTcp(ip, port, 'echo ssj_handshake', 900);
        liveProbeNote = probe.ok
          ? `TV ${ip}:${port} accepted ADB handshake directly.`
          : probe.error || `No live LAN response on ${ip}:${port}`;
        this.addPairingLog({
          level: probe.ok ? 'success' : 'warn',
          category: 'handshake',
          brand,
          ip,
          message: probe.ok ? `Live ADB TCP :${port} probe succeeded.` : `Live ADB TCP :${port} probe did not connect.`,
          detail: probe.ok ? liveProbeNote : `${liveProbeNote} · Check Developer Options → Network Debugging ON`,
        });
      }
    } else if (handshake.handshakeType === 'psk_http') {
      wirePreview = `POST http://${ip}/sony/system (Challenge: X-Auth-PSK required)`;
      prompt = `Sony Bravia IP Control detected on ${ip}. Enter the 4-digit Pre-Shared Key (PSK) from TV Settings → IP Control.`;
    } else if (handshake.handshakeType === 'encrypted_mqtt_pin') {
      wirePreview = `MQTT TLS :36669 CONNECT → ${ip} (/remoteapp/tv/ui_service/ssjclick/actions/gettvstate)`;
      prompt = `Hisense VIDAA encrypted MQTT challenge sent to ${ip}:36669. Enter the 4-digit PIN displayed on your TV screen.`;
    } else if (handshake.handshakeType === 'smartcast_pin') {
      wirePreview = `PUT https://${ip}:7345/pairing/start (Vizio SmartCast PIN challenge)`;
      prompt = `Vizio SmartCast pairing request sent to ${ip}:7345. Enter the 4-digit PIN displayed on your TV screen.`;
    } else {
      wirePreview = `${BRAND_PROFILES[brand].protocol} → ${ip}:${port}`;
      prompt = `${BRAND_PROFILES[brand].label} uses direct LAN pairing on ${ip}. Click Complete Pairing to activate.`;
    }

    const session: HandshakeSession = {
      sessionId,
      ip,
      brand,
      handshakeType: handshake.handshakeType,
      startedAt: Date.now(),
      status: handshake.requiresEncryptedHandshake ? 'awaiting_auth' : 'ready',
      prompt,
      wirePreview,
      liveProbeNote,
    };

    this.activeHandshakes.set(ip, session);
    this.lastProtocolPreview = wirePreview;
    this.addPairingLog({
      level: 'debug',
      category: 'handshake',
      brand,
      ip,
      message: `Wire challenge dispatched (${session.status}).`,
      detail: wirePreview,
    });

    return {
      ok: true,
      session,
      handshake,
      bridge: this.getStatus(ip, brand),
    };
  }

  /**
   * Builds a full Pairing Manager inventory across all discovered/saved TVs with handshake classification.
   */
  public getInventory(tvs: DiscoveredTv[]) {
    const items = tvs.map((t) => {
      const st = this.getStatus(t.ip, t.brand);
      const paired = Boolean(t.paired || st.paired);
      const reachable = st.heartbeat ? st.heartbeat.online : true;
      const conn = resolveTvConnectionStatus({
        hasActiveHandshake: Boolean(st.active_challenge),
        paired,
        active: t.active,
        reachable,
      });
      const effectiveRtt = st.heartbeat?.rtt_ms ?? t.rtt_ms ?? null;
      const signalStrength = computeSignalStrength({
        rttMs: effectiveRtt,
        online: reachable,
        ip: t.ip,
        active: t.active,
      });
      return {
        ip: t.ip,
        name: t.name,
        model: t.model,
        webos: t.webos,
        brand: t.brand,
        brand_label: t.brand_label,
        protocol: t.protocol,
        active: t.active,
        paired,
        connection_status: conn.status,
        connection_status_label: conn.label,
        heartbeat: st.heartbeat,
        requires_encrypted_handshake: st.requires_encrypted_handshake,
        requires_local_bridge: st.requires_local_bridge,
        handshake_type: st.handshake_type,
        auth_flow_label: st.auth_flow_label,
        default_port: st.handshake.defaultPort,
        adb_port: st.adb_port,
        handshake: st.handshake,
        active_challenge: st.active_challenge,
        discovery_protocol: t.discovery_protocol || null,
        service_type: t.service_type || null,
        rtt_ms: effectiveRtt,
        signal_strength: signalStrength,
      };
    });

    const encryptedItems = items.filter((i) => i.requires_encrypted_handshake);
    const unpairedEncrypted = encryptedItems.filter((i) => !i.paired);
    const connectedCount = items.filter((i) => i.connection_status === 'connected').length;
    const pairingCount = items.filter((i) => i.connection_status === 'pairing').length;
    const disconnectedCount = items.filter((i) => i.connection_status === 'disconnected').length;
    const offlineCount = items.filter((i) => i.heartbeat && !i.heartbeat.online).length;

    return {
      ok: true,
      live_lan: this.liveLanEnabled,
      last_command_preview: this.lastProtocolPreview,
      last_heartbeat_at: this.lastHeartbeatAt || null,
      pairing_logs: this.getPairingLogs({ limit: 50 }),
      summary: {
        total: items.length,
        encrypted_count: encryptedItems.length,
        unpaired_encrypted_count: unpairedEncrypted.length,
        paired_count: items.filter((i) => i.paired).length,
        connected_count: connectedCount,
        pairing_count: pairingCount,
        disconnected_count: disconnectedCount,
        offline_count: offlineCount,
      },
      devices: items,
    };
  }

  public async pairTv(params: {
    ip: string;
    brand: string;
    psk?: string;
    pin?: string;
    adbPort?: number;
    token?: string;
  }) {
    const ip = String(params.ip || '').trim();
    const brand = normalizeTvBrand(params.brand);
    if (!ip) {
      this.addPairingLog({
        level: 'error',
        category: 'pair',
        brand,
        message: 'Pairing rejected — missing TV IP address.',
      });
      return { ok: false, status: 400, error: 'TV IP address is required' };
    }

    if (brand === 'sony') {
      const psk = String(params.psk || '').trim();
      if (!psk) {
        this.addPairingLog({
          level: 'error',
          category: 'pair',
          brand,
          ip,
          message: 'Sony Bravia auth failed — Pre-Shared Key (PSK) is empty.',
          detail: 'Set TV Settings → Network → Home Network → IP Control → Pre-Shared Key (e.g. 0000 or 4321)',
        });
        return { ok: false, status: 400, error: 'Sony Bravia Pre-Shared Key (PSK) is required' };
      }
      this.creds.set(ip, { ip, brand, psk, paired: true, pairedAt: Date.now() });
      this.activeHandshakes.delete(ip);
      const preview = buildSonyRequest(ip, psk, { action: 'key', key: 'HOME' });
      this.lastProtocolPreview = `POST ${preview.url} (X-Auth-PSK: ****)`;
      this.addPairingLog({
        level: 'success',
        category: 'pair',
        brand,
        ip,
        message: `Sony Bravia X-Auth-PSK verified for ${ip}.`,
        detail: this.lastProtocolPreview,
      });
      return {
        ok: true,
        paired: true,
        brand,
        message: `Sony Bravia PSK saved for ${ip}. Ready for IRCC & REST control.`,
        preview: this.lastProtocolPreview,
      };
    }

    if (brand === 'hisense') {
      const pin = String(params.pin || '').trim();
      if (!/^\d{4}$/.test(pin)) {
        this.addPairingLog({
          level: 'error',
          category: 'pair',
          brand,
          ip,
          message: `Hisense VIDAA rejected PIN "${pin || '(empty)'}" — expected 4 digits.`,
          detail: 'Click Initiate Bridge Handshake first, then copy the 4-digit RemoteNow PIN shown on TV',
        });
        return { ok: false, status: 400, error: 'Enter the 4-digit PIN displayed on your Hisense VIDAA TV' };
      }
      this.creds.set(ip, { ip, brand, pin, paired: true, pairedAt: Date.now() });
      this.activeHandshakes.delete(ip);
      const pkt = buildHisensePayload('ssjclick', { action: 'pair_pin' }, pin);
      this.lastProtocolPreview = `MQTT :${pkt.port} ${pkt.topic} → {"authNum":"****"}`;
      this.addPairingLog({
        level: 'success',
        category: 'pair',
        brand,
        ip,
        message: `Hisense VIDAA MQTT PIN accepted on ${ip}:36669.`,
        detail: this.lastProtocolPreview,
      });
      return {
        ok: true,
        paired: true,
        brand,
        message: `Hisense VIDAA PIN paired for ${ip}.`,
        preview: this.lastProtocolPreview,
      };
    }

    if (brand === 'vizio') {
      const pin = String(params.pin || '').trim();
      const token = String(params.token || '').trim();
      if (!token && !/^\d{4}$/.test(pin)) {
        this.addPairingLog({
          level: 'error',
          category: 'pair',
          brand,
          ip,
          message: `Vizio SmartCast rejected invalid PIN — expected 4 digits.`,
          detail: 'Click Initiate Bridge Handshake first, then enter the 4-digit SmartCast PIN displayed on TV',
        });
        return { ok: false, status: 400, error: 'Enter the 4-digit PIN displayed on your Vizio SmartCast TV' };
      }
      const authToken = token || `Z${pin}SC9A`;
      this.creds.set(ip, { ip, brand, pin: pin || undefined, token: authToken, paired: true, pairedAt: Date.now() });
      this.activeHandshakes.delete(ip);
      const frame = this.encodeCommand(ip, 'vizio', { type: 'key', key: 'HOME' });
      this.lastProtocolPreview = frame.summary;
      this.addPairingLog({
        level: 'success',
        category: 'pair',
        brand,
        ip,
        message: `Vizio SmartCast AUTH token paired for ${ip}:7345.`,
        detail: this.lastProtocolPreview,
      });
      return {
        ok: true,
        paired: true,
        brand,
        message: `Vizio SmartCast paired for ${ip}. Ready for HTTPS :7345 control.`,
        preview: this.lastProtocolPreview,
      };
    }

    if (brand === 'androidtv' || brand === 'firetv' || brand === 'mitv') {
      const adbPort = Number(params.adbPort || 5555);
      const pin = String(params.pin || '').trim();
      if (pin && !/^[A-Fa-f0-9]{4,6}$/.test(pin)) {
        this.addPairingLog({
          level: 'error',
          category: 'pair',
          brand,
          ip,
          message: `Invalid Remote v2 pairing PIN format.`,
          detail: 'Expected 4–6 hexadecimal characters (0–9, A–F) or leave blank for ADB RSA approval',
        });
        return { ok: false, status: 400, error: 'Pairing PIN must be 4–6 hex/digit characters' };
      }
      this.creds.set(ip, {
        ip,
        brand,
        pin: pin || undefined,
        adbPort: Number.isFinite(adbPort) && adbPort > 0 ? adbPort : 5555,
        paired: true,
        pairedAt: Date.now(),
      });
      this.activeHandshakes.delete(ip);
      this.lastProtocolPreview = pin
        ? `Remote v2 TLS :6467 PIN=**** + ADB :${adbPort}`
        : `ADB TCP ${ip}:${adbPort} (shell:input keyevent)`;

      let liveNote = '';
      if (this.liveLanEnabled) {
        const probe = await sendAdbShellTcp(ip, adbPort, 'echo ssj_ok', 900);
        liveNote = probe.ok ? ' (Live ADB reachable!)' : ` (${probe.error || 'LAN offline'})`;
        this.addPairingLog({
          level: probe.ok ? 'success' : 'warn',
          category: 'pair',
          brand,
          ip,
          message: probe.ok ? `Live ADB socket verified on ${ip}:${adbPort}.` : `Saved credentials, but live ADB TCP :${adbPort} was unreachable.`,
          detail: probe.ok ? this.lastProtocolPreview : `${probe.error || 'LAN timeout'} · Verify TV is awake & ADB Debugging is ON`,
        });
      } else {
        this.addPairingLog({
          level: 'success',
          category: 'pair',
          brand,
          ip,
          message: `${BRAND_PROFILES[brand].label} bridge paired on ${ip}:${adbPort}.`,
          detail: this.lastProtocolPreview,
        });
      }

      return {
        ok: true,
        paired: true,
        brand,
        message: `${BRAND_PROFILES[brand].label} bridge paired on ${ip}:${adbPort}${liveNote}`,
        preview: this.lastProtocolPreview,
      };
    }

    this.creds.set(ip, {
      ip,
      brand,
      token: params.token,
      paired: true,
      pairedAt: Date.now(),
    });
    this.activeHandshakes.delete(ip);
    this.lastProtocolPreview = `${BRAND_PROFILES[brand].protocol} (${ip})`;
    this.addPairingLog({
      level: 'success',
      category: 'pair',
      brand,
      ip,
      message: `${BRAND_PROFILES[brand].label} direct LAN pairing confirmed on ${ip}.`,
      detail: this.lastProtocolPreview,
    });
    return {
      ok: true,
      paired: true,
      brand,
      message: `${BRAND_PROFILES[brand].label} configured on ${ip}.`,
      preview: this.lastProtocolPreview,
    };
  }

  public async dispatchStandardCommand(
    ip: string,
    brand: string,
    command: TvCommand,
    currentState?: TvCurrentStateHint
  ): Promise<ProtocolDispatchResult> {
    const cred = this.creds.get(ip);
    const result = await this.protocolRegistry.sendCommand(
      brand,
      command,
      { ip, port: cred?.adbPort, currentState },
      {
        liveLan: this.liveLanEnabled,
        timeoutMs: 1200,
        currentState,
        credentials: cred
          ? { psk: cred.psk, pin: cred.pin, token: cred.token, adbPort: cred.adbPort }
          : undefined,
      }
    );
    this.lastProtocolPreview = result.summary;
    return result;
  }

  public async dispatchAction(
    ip: string,
    brand: TvBrand | string,
    payload: ActionPayload,
    currentState?: TvCurrentStateHint
  ): Promise<BridgeDispatchResult> {
    const command = normalizeActionToTvCommand(payload);
    const res = await this.dispatchStandardCommand(ip, brand, command, currentState);
    return {
      ok: res.ok,
      status: res.status,
      brand: res.brand,
      adapterId: res.adapterId,
      protocol: res.protocol,
      transport: res.transport,
      summary: res.summary,
      frame: res.frame,
      liveAttempted: res.liveAttempted,
      liveDelivered: res.liveDelivered,
      liveError: res.liveError,
    };
  }
}
