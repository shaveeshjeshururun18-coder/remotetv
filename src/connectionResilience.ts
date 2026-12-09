import dgram from 'node:dgram';
import os from 'node:os';

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const MAC_CLEAN_RE = /^[0-9a-f]{12}$/i;

export interface DiscoveredTvCandidate {
  ip: string;
  brand?: string;
  name?: string;
  model?: string;
  mac?: string;
}

export interface SavedTvIdentity {
  ip: string;
  brand: string;
  name?: string;
  mac?: string;
  lastSeenAt: number;
}

export interface IpHealResult {
  healed: boolean;
  oldIp: string;
  newIp: string;
  matchedBy: 'exact_ip' | 'mac' | 'brand_name' | 'none';
  mac?: string;
  reason: string;
}

export interface DiagnosticCheck {
  id: string;
  title: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  fixHint?: string;
}

export interface ConnectionDiagnosticReport {
  tvIp: string;
  brand: string;
  mac: string;
  overallStatus: 'healthy' | 'degraded' | 'offline';
  localSubnets: string[];
  checks: DiagnosticCheck[];
  brandChecklist: string[];
  healedCandidate: IpHealResult | null;
  checkedAt: number;
}

export interface SmartWakeResult {
  ok: boolean;
  mac: string;
  targetsSent: string[];
  ports: number[];
  brandWakeAttempted: boolean;
  message: string;
}

export function isValidIpv4(ip: string): boolean {
  return IPV4_RE.test(String(ip || '').trim());
}

export function normalizeMacAddress(raw: string): string {
  const hex = String(raw || '')
    .trim()
    .replace(/[^0-9a-fA-F]/g, '')
    .toUpperCase();
  if (!MAC_CLEAN_RE.test(hex)) return '';
  return hex.match(/.{1,2}/g)!.join(':');
}

export function buildMagicPacket(mac: string): Buffer | null {
  const normalized = normalizeMacAddress(mac);
  if (!normalized) return null;
  const macBytes = Buffer.from(normalized.replace(/:/g, ''), 'hex');
  if (macBytes.length !== 6) return null;

  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6);
  }
  return packet;
}

export function resolveBroadcastTargets(tvIp: string, localIpv4List: string[] = []): string[] {
  const targets = new Set<string>(['255.255.255.255']);
  const candidates = [tvIp, ...localIpv4List];
  for (const ip of candidates) {
    const clean = String(ip || '').trim();
    if (!isValidIpv4(clean)) continue;
    const parts = clean.split('.');
    targets.add(`${parts[0]}.${parts[1]}.${parts[2]}.255`);
  }
  return Array.from(targets);
}

export function getLocalLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal && isValidIpv4(iface.address)) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

export function getSubnetPrefix24(ip: string): string {
  const clean = String(ip || '').trim();
  if (!isValidIpv4(clean)) return '';
  const parts = clean.split('.');
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

export function resolveHealedIp(
  expected: { ip: string; brand: string; name?: string; mac?: string },
  discovered: DiscoveredTvCandidate[]
): IpHealResult {
  const oldIp = String(expected.ip || '').trim();
  const normBrand = String(expected.brand || 'lg').trim().toLowerCase();
  const normMac = normalizeMacAddress(expected.mac || '');
  const normName = String(expected.name || '').trim().toLowerCase();

  // 1. If exact IP is still present in live discovery, no drift occurred
  const exact = discovered.find((d) => String(d.ip || '').trim() === oldIp);
  if (exact) {
    return {
      healed: false,
      oldIp,
      newIp: oldIp,
      matchedBy: 'exact_ip',
      mac: normalizeMacAddress(exact.mac || normMac) || undefined,
      reason: 'TV is still reachable at its saved IP address.',
    };
  }

  // 2. Match by MAC address (strongest DHCP drift indicator)
  if (normMac) {
    const byMac = discovered.find((d) => {
      const candidateMac = normalizeMacAddress(d.mac || '');
      return candidateMac !== '' && candidateMac === normMac;
    });
    if (byMac && isValidIpv4(byMac.ip)) {
      return {
        healed: true,
        oldIp,
        newIp: byMac.ip,
        matchedBy: 'mac',
        mac: normMac,
        reason: `DHCP IP change detected via MAC (${normMac}): ${oldIp} -> ${byMac.ip}.`,
      };
    }
  }

  // 3. Match by unique (brand + name/model) fingerprint
  if (normName) {
    const matches = discovered.filter((d) => {
      const dBrand = String(d.brand || '').trim().toLowerCase();
      const dName = String(d.name || '').trim().toLowerCase();
      const dModel = String(d.model || '').trim().toLowerCase();
      return dBrand === normBrand && (dName === normName || (dModel && normName.includes(dModel)));
    });
    if (matches.length === 1 && isValidIpv4(matches[0].ip)) {
      return {
        healed: true,
        oldIp,
        newIp: matches[0].ip,
        matchedBy: 'brand_name',
        mac: normalizeMacAddress(matches[0].mac || normMac) || undefined,
        reason: `TV relocated by router DHCP (${matches[0].name || matches[0].model || 'TV'}): ${oldIp} -> ${matches[0].ip}.`,
      };
    }
  }

  return {
    healed: false,
    oldIp,
    newIp: oldIp,
    matchedBy: 'none',
    mac: normMac || undefined,
    reason: 'No relocated TV matched the saved MAC address or device name.',
  };
}

export function getBrandWakeAndNetworkChecklist(brand: string): string[] {
  const b = String(brand || 'lg').trim().toLowerCase();
  switch (b) {
    case 'lg':
      return [
        'Enable Settings → General → Devices → External Devices → TV On With Mobile (Turn on via Wi-Fi).',
        'Enable Quick Start+ so webOS stays responsive in standby.',
        'Ensure phone and LG TV share the same Wi-Fi SSID (disable Router AP / Client Isolation).',
      ];
    case 'samsung':
      return [
        'Enable Settings → General → Network → Expert Settings → Power On with Mobile.',
        'Enable IP Remote in Expert Settings so LAN commands stay authorized.',
        'Accept the on-screen Allow prompt on the Samsung TV when re-pairing.',
      ];
    case 'sony':
      return [
        'Enable Settings → Network & Internet → Home Network → IP Control → Authentication (Normal & Pre-Shared Key).',
        'Enable Settings → Network & Internet → Remote Start so Wake-on-LAN powers on the Bravia.',
        'Confirm your Pre-Shared Key (PSK) matches the key saved in Pairing Manager.',
      ];
    case 'roku':
    case 'tcl':
      return [
        'Set Settings → System → Advanced System Settings → Control by mobile apps → Permissive (or Enabled).',
        'Enable Settings → System → Power → Fast TV Start so power-on works over Wi-Fi.',
      ];
    case 'androidtv':
    case 'googletv':
    case 'firetv':
    case 'mitv':
      return [
        'Enable Developer Options → Network Debugging / ADB over Network.',
        'Keep "Stay Awake / Networked Standby" enabled so the TV stays reachable on LAN.',
      ];
    default:
      return [
        'Verify your phone and Smart TV are connected to the same local Wi-Fi network (not Guest Wi-Fi).',
        'Disable Router AP Isolation / Client Isolation so local devices can discover each other.',
        'Enable Wake-on-LAN / Mobile TV On in your TV Network settings for reliable Power On.',
      ];
  }
}

export function diagnoseTvConnection(input: {
  tvIp: string;
  brand: string;
  mac?: string;
  localIps: string[];
  tcpPortOpen: boolean;
  latencyMs: number | null;
  discovered: DiscoveredTvCandidate[];
  savedName?: string;
}): ConnectionDiagnosticReport {
  const tvIp = String(input.tvIp || '').trim();
  const brand = String(input.brand || 'lg').trim().toLowerCase();
  const mac = normalizeMacAddress(input.mac || '');
  const localSubnets = Array.from(new Set(input.localIps.map(getSubnetPrefix24).filter(Boolean)));
  const tvSubnet = getSubnetPrefix24(tvIp);
  const checks: DiagnosticCheck[] = [];

  // 1. Valid IP & Subnet match (AP Isolation / Guest Wi-Fi / 2.4 vs 5GHz VLAN split)
  if (!isValidIpv4(tvIp)) {
    checks.push({
      id: 'ip_valid',
      title: 'TV IP Address',
      status: 'fail',
      detail: 'No valid IPv4 address is configured for the active TV.',
      fixHint: 'Run Auto-Scan Wi-Fi or enter your TV IP address from TV Network Settings.',
    });
  } else if (localSubnets.length > 0 && tvSubnet && !localSubnets.includes(tvSubnet)) {
    checks.push({
      id: 'subnet_match',
      title: 'Wi-Fi Subnet & AP Isolation',
      status: 'warn',
      detail: `TV IP (${tvSubnet}.*) differs from local network (${localSubnets.join(', ')}.*).`,
      fixHint: 'Connect phone and TV to the same Wi-Fi network and disable Guest Wi-Fi or AP Isolation.',
    });
  } else {
    checks.push({
      id: 'subnet_match',
      title: 'Wi-Fi Subnet Match',
      status: 'pass',
      detail: `TV (${tvIp}) is on a compatible local subnet.`,
    });
  }

  // 2. Direct TCP control port reachability
  if (input.tcpPortOpen) {
    checks.push({
      id: 'port_reachable',
      title: 'TV Control Port Reachable',
      status: 'pass',
      detail:
        input.latencyMs !== null
          ? `Connected cleanly in ${Math.round(input.latencyMs)} ms.`
          : 'Control port responded on local network.',
    });
  } else {
    checks.push({
      id: 'port_reachable',
      title: 'TV Control Port Unreachable',
      status: 'fail',
      detail: `Could not reach ${tvIp || 'TV'} on its control port — TV may be in deep standby or its IP changed.`,
      fixHint: 'Try Smart Wake (WoL) if the TV is asleep, or run Auto-Heal IP if your router reassigned DHCP.',
    });
  }

  // 3. DHCP Drift check
  const healedCandidate = resolveHealedIp(
    { ip: tvIp, brand, name: input.savedName, mac },
    input.discovered
  );
  if (healedCandidate.healed) {
    checks.push({
      id: 'dhcp_drift',
      title: 'Router DHCP IP Change Detected',
      status: 'warn',
      detail: healedCandidate.reason,
      fixHint: `Tap "Apply Healed IP (${healedCandidate.newIp})" to reconnect immediately without re-pairing.`,
    });
  } else {
    checks.push({
      id: 'dhcp_drift',
      title: 'DHCP IP Stability',
      status: 'pass',
      detail: 'No conflicting IP relocation detected for this TV.',
    });
  }

  // 4. Wake-on-LAN readiness (the #1 standby power-on wall)
  if (mac) {
    checks.push({
      id: 'wol_ready',
      title: 'Wake-on-LAN MAC Saved',
      status: 'pass',
      detail: `MAC ${mac} is cached for multi-subnet Smart Wake magic packets.`,
    });
  } else {
    checks.push({
      id: 'wol_ready',
      title: 'Wake-on-LAN MAC Missing',
      status: 'warn',
      detail: 'Powering on from deep sleep requires the TV MAC address (or Android IR Blaster fallback).',
      fixHint: 'Save the TV MAC address from TV Settings → Network Status, or use IR Blaster on supported phones.',
    });
  }

  // 5. Local discovery visibility (AP Isolation detector)
  if (input.discovered.length > 0) {
    checks.push({
      id: 'mdns_visibility',
      title: 'Local mDNS / SSDP Discovery',
      status: 'pass',
      detail: `${input.discovered.length} smart TV device(s) visible on the local network.`,
    });
  } else {
    checks.push({
      id: 'mdns_visibility',
      title: 'No Local mDNS Peers Found',
      status: 'warn',
      detail: 'Zero TVs replied to local multicast discovery — Router AP/Client Isolation may be enabled.',
      fixHint: 'Disable AP Isolation / Multicast Filtering in your router or assign a static IP to the TV.',
    });
  }

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');
  const overallStatus = hasFail ? 'offline' : hasWarn ? 'degraded' : 'healthy';

  return {
    tvIp,
    brand,
    mac,
    overallStatus,
    localSubnets,
    checks,
    brandChecklist: getBrandWakeAndNetworkChecklist(brand),
    healedCandidate: healedCandidate.healed ? healedCandidate : null,
    checkedAt: Date.now(),
  };
}

export async function sendSmartWakePackets(
  mac: string,
  tvIp: string
): Promise<{ ok: boolean; targetsSent: string[]; ports: number[]; error?: string }> {
  const packet = buildMagicPacket(mac);
  if (!packet) {
    return {
      ok: false,
      targetsSent: [],
      ports: [],
      error: 'Valid TV MAC address (AA:BB:CC:DD:EE:FF) is required for Wake-on-LAN.',
    };
  }

  const targets = resolveBroadcastTargets(tvIp, getLocalLanIpv4Addresses());
  const ports = [9, 7];
  const sent: string[] = [];

  await new Promise<void>((resolve) => {
    const sock = dgram.createSocket('udp4');
    sock.on('error', () => {
      try {
        sock.close();
      } catch {
        // ignore close error
      }
      resolve();
    });

    sock.bind(() => {
      try {
        sock.setBroadcast(true);
      } catch {
        // ignore broadcast flag failure in restricted sandboxes
      }

      let pending = targets.length * ports.length;
      const doneOne = () => {
        pending -= 1;
        if (pending <= 0) {
          try {
            sock.close();
          } catch {
            // ignore
          }
          resolve();
        }
      };

      for (const target of targets) {
        for (const port of ports) {
          sock.send(packet, 0, packet.length, port, target, (err) => {
            if (!err) {
              sent.push(`${target}:${port}`);
            }
            doneOne();
          });
        }
      }
    });
  });

  return {
    ok: true,
    targetsSent: Array.from(new Set(sent)),
    ports,
  };
}
