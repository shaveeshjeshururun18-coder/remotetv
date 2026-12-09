import dgram from 'node:dgram';
import os from 'node:os';
import { BRAND_PROFILES, TvBrand } from './tvState.ts';
import { HandshakeSpec, inspectTvHandshake } from './universalBridge.ts';

export type DiscoveryProtocol = 'SSDP' | 'mDNS' | 'SSDP + mDNS';

export const MDNS_MULTICAST_ADDR = '224.0.0.251';
export const MDNS_PORT = 5353;

export interface ScannedTvDevice {
  ip: string;
  brand: TvBrand;
  brand_label: string;
  name: string;
  model: string;
  webos: string;
  protocol: string;
  discovery_protocol: DiscoveryProtocol;
  service_type: string;
  hostname?: string;
  mac?: string;
  location?: string;
  port: number;
  rtt_ms: number;
  last_seen_ms?: number;
  handshake: HandshakeSpec;
}

export interface NetworkScanResult {
  ok: boolean;
  mode: 'live_udp' | 'simulated_preview';
  duration_ms: number;
  interfaces_probed: string[];
  probes_sent: {
    ssdp: string[];
    mdns: string[];
  };
  udp_live_hits: number;
  devices: ScannedTvDevice[];
}

export const SSDP_SEARCH_TARGETS = [
  'urn:lge-com:service:webos-second-screen:1',
  'urn:schemas-sony-com:service:IRCC:1',
  'roku:ecp',
  'urn:dial-multiscreen-org:service:dial:1',
  'ssdp:all',
];

/**
 * LG webOS specific RFC 6763 DNS-SD / mDNS service types advertised on 224.0.0.251:5353.
 * - `_webos._tcp.local` & `_lg-smart-tv._tcp.local`: LG webOS second-screen / SSAP advertisements
 * - `_airplay._tcp.local`: LG webOS 4.5+ OLED / NanoCell / UHD TVs (TXT manufacturer=LG Electronics)
 * - `_hap._tcp.local`: HomeKit-enabled LG webOS TVs (TXT md=OLED.../LG)
 */
export const LG_WEBOS_MDNS_SERVICES = [
  '_webos._tcp.local',
  '_lg-smart-tv._tcp.local',
  '_lge-tv._tcp.local',
  '_airplay._tcp.local',
  '_hap._tcp.local',
];

export const MDNS_SERVICE_QUERIES = [
  ...LG_WEBOS_MDNS_SERVICES,
  '_samsungmsf._tcp.local',
  '_smartview._tcp.local',
  '_sony-bravia._tcp.local',
  '_roku._tcp.local',
  '_androidtvremote2._tcp.local',
  '_amzn-wplay._tcp.local',
  '_mi-connect._tcp.local',
  '_googlecast._tcp.local',
  '_vidaa._tcp.local',
];

const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const MAC_RE = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;

export function isValidIpv4(ip: string): boolean {
  return IPV4_RE.test(String(ip || '').trim());
}

/**
 * Enumerates active non-internal IPv4 network interfaces from the OS network stack
 * so mDNS/SSDP multicast sockets bind and transmit on every LAN/Wi-Fi adapter.
 */
export function listLanIpv4Interfaces(): string[] {
  const ifaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal && isValidIpv4(info.address)) {
        addresses.push(info.address);
      }
    }
  }
  return Array.from(new Set(addresses));
}

/**
 * Builds a standard SSDP M-SEARCH UDP multicast datagram (239.255.255.250:1900).
 */
export function buildSsdpSearchPacket(searchTarget: string, mxSeconds = 1): Buffer {
  const payload = [
    'M-SEARCH * HTTP/1.1',
    'HOST: 239.255.255.250:1900',
    'MAN: "ssdp:discover"',
    `MX: ${Math.max(1, Math.min(5, Math.round(mxSeconds)))}`,
    `ST: ${searchTarget}`,
    'USER-AGENT: SSJ-Click/2.0 UPnP/1.1',
    '',
    '',
  ].join('\r\n');
  return Buffer.from(payload, 'utf8');
}

/**
 * Classifies a Smart TV brand from SSDP headers or mDNS PTR/SRV/TXT strings.
 */
export function classifyBrandFromDiscovery(text: string): TvBrand | null {
  const s = text.toLowerCase();
  if (
    s.includes('lge-com') ||
    s.includes('webos') ||
    s.includes('lg smart tv') ||
    s.includes('lg-smart-tv') ||
    s.includes('lge-tv') ||
    s.includes('lg electronics') ||
    s.includes('lgtv') ||
    /\blg[\s_-]?(oled|nanocell|qned|uhd|32lm|43u|55c|65c|77c|48c)/i.test(text)
  ) {
    return 'lg';
  }
  if (s.includes('amzn-wplay') || s.includes('firetv') || s.includes('fire tv') || s.includes('aftm') || s.includes('amazon')) {
    return 'firetv';
  }
  if (s.includes('xiaomi') || s.includes('mi-connect') || s.includes('mitv') || s.includes('mi tv') || s.includes('patchwall')) {
    return 'mitv';
  }
  if (s.includes('vidaa') || s.includes('hisense') || s.includes('remote-now')) {
    return 'hisense';
  }
  if (s.includes('sony') || s.includes('bravia') || s.includes('ircc')) {
    return 'sony';
  }
  if (s.includes('roku') || s.includes('ecp')) {
    return 'roku';
  }
  if (s.includes('samsung') || s.includes('tizen') || s.includes('samsungmsf') || s.includes('smartview')) {
    return 'samsung';
  }
  if (s.includes('androidtv') || s.includes('googlecast') || s.includes('google tv') || s.includes('android tv')) {
    return 'androidtv';
  }
  return null;
}

/**
 * Parses a raw SSDP HTTP/1.1 200 OK UDP response into a ScannedTvDevice (or null if not a Smart TV).
 */
export function parseSsdpResponse(rawPacket: string, remoteIp: string, rttMs = 12): ScannedTvDevice | null {
  const ip = String(remoteIp || '').trim();
  if (!isValidIpv4(ip)) return null;

  const headers: Record<string, string> = {};
  for (const line of rawPacket.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      const k = line.slice(0, idx).trim().toLowerCase();
      const v = line.slice(idx + 1).trim();
      headers[k] = v;
    }
  }

  const combined = `${headers.st || ''} ${headers.server || ''} ${headers.usn || ''} ${headers.location || ''} ${headers['x-friendly-name'] || ''}`;
  const brand = classifyBrandFromDiscovery(combined);
  if (!brand) return null;

  const profile = BRAND_PROFILES[brand];
  const handshake = inspectTvHandshake(brand);
  const friendlyName = headers['x-friendly-name'] || extractModelFromSsdp(headers, brand);
  const locationPortMatch = (headers.location || '').match(/:(\d{2,5})\b/);
  const port = locationPortMatch ? Number(locationPortMatch[1]) : handshake.defaultPort;

  return {
    ip,
    brand,
    brand_label: profile.label,
    name: friendlyName,
    model: friendlyName.replace(/\s*\([^)]+\)\s*$/, '').trim() || `${profile.label} Smart TV`,
    webos: profile.osDefault,
    protocol: profile.protocol,
    discovery_protocol: 'SSDP',
    service_type: headers.st || 'ssdp:all',
    location: headers.location,
    port,
    rtt_ms: Math.max(1, Math.round(rttMs)),
    last_seen_ms: Date.now(),
    handshake,
  };
}

function extractModelFromSsdp(headers: Record<string, string>, brand: TvBrand): string {
  const server = headers.server || '';
  const profile = BRAND_PROFILES[brand];
  const m = server.match(/(?:WebOS|Tizen|Roku|Bravia|Android|VIDAA)[^\s/]*/i);
  if (brand === 'lg') return m ? `LG ${m[0]}` : 'LG webOS TV';
  if (brand === 'sony') return 'Sony Bravia Smart TV';
  if (brand === 'roku') return 'Roku / TCL Smart TV';
  if (brand === 'samsung') return 'Samsung Tizen TV';
  return `${profile.label} Smart TV`;
}

function encodeDnsName(name: string): Buffer {
  const chunks: Buffer[] = [];
  for (const label of name.split('.').filter(Boolean)) {
    const lb = Buffer.from(label, 'utf8');
    if (lb.length > 63) {
      chunks.push(Buffer.from([63]), lb.subarray(0, 63));
    } else {
      chunks.push(Buffer.from([lb.length]), lb);
    }
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

/**
 * Encodes a wire-compliant RFC 6762 mDNS DNS-SD PTR query packet (UDP 224.0.0.251:5353).
 * Setting `preferUnicastResponse = true` sets the RFC 6762 QU bit (`0x8001`) so responders
 * reply directly to ephemeral ports as well as multicast port 5353.
 */
export function encodeMdnsQuery(serviceNames: string[], preferUnicastResponse = true): Buffer {
  const names = serviceNames.filter(Boolean);
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x0000, 0); // Transaction ID = 0 for mDNS
  header.writeUInt16BE(0x0000, 2); // Standard query flags
  header.writeUInt16BE(names.length, 4); // QDCOUNT
  header.writeUInt16BE(0, 6); // ANCOUNT
  header.writeUInt16BE(0, 8); // NSCOUNT
  header.writeUInt16BE(0, 10); // ARCOUNT

  const qclass = preferUnicastResponse ? 0x8001 : 0x0001; // QU=1 IN or QM IN
  const parts: Buffer[] = [header];
  for (const name of names) {
    for (const label of name.split('.').filter(Boolean)) {
      const lb = Buffer.from(label, 'utf8');
      parts.push(Buffer.from([lb.length]), lb);
    }
    const trailer = Buffer.alloc(5);
    trailer.writeUInt8(0, 0); // Root label terminator
    trailer.writeUInt16BE(12, 1); // QTYPE = PTR (12)
    trailer.writeUInt16BE(qclass, 3); // QCLASS = IN (1) | optional QU bit
    parts.push(trailer);
  }
  return Buffer.concat(parts);
}

/**
 * Reads a DNS domain name with strict RFC 1035 compression pointer bounds & loop protection.
 */
export function readDnsName(buf: Buffer, offset: number): { name: string; nextOffset: number } {
  const labels: string[] = [];
  let pos = offset;
  let jumped = false;
  let nextOffset = offset;
  let safety = 0;
  const visitedOffsets = new Set<number>();

  while (pos >= 0 && pos < buf.length && safety++ < 64) {
    if (visitedOffsets.has(pos)) break;
    visitedOffsets.add(pos);

    const len = buf[pos];
    if (len === 0) {
      if (!jumped) nextOffset = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) break;
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1];
      if (ptr >= buf.length) break;
      if (!jumped) nextOffset = pos + 2;
      pos = ptr;
      jumped = true;
      continue;
    }
    if ((len & 0xc0) !== 0) break; // Invalid reserved label bits
    pos += 1;
    if (pos + len > buf.length) break;
    labels.push(buf.subarray(pos, pos + len).toString('utf8'));
    pos += len;
    if (!jumped) nextOffset = pos;
  }

  return { name: labels.join('.'), nextOffset };
}

export interface MdnsResponseOptions {
  targetHost?: string;
  port?: number;
  ipv4?: string;
}

/**
 * Builds a wire-compliant RFC 6762 / 6763 mDNS response packet with PTR, TXT, optional SRV (type 33),
 * and optional A (type 1) records for unit testing and preview fallback.
 */
export function encodeMdnsResponse(
  serviceType: string,
  instanceName: string,
  txtPairs: string[] = [],
  options?: MdnsResponseOptions
): Buffer {
  const fqInstance = `${instanceName}.${serviceType}`;
  const targetHost = options?.targetHost || `${instanceName.replace(/[^a-zA-Z0-9-]/g, '')}.local`;
  const hasSrv = typeof options?.port === 'number' && options.port > 0;
  const hasA = Boolean(options?.ipv4 && isValidIpv4(options.ipv4));

  const anCount = 1 + (txtPairs.length > 0 ? 1 : 0);
  const arCount = (hasSrv ? 1 : 0) + (hasA ? 1 : 0);

  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(0x8400, 2); // QR=1, AA=1
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(anCount, 6);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(arCount, 10);

  const ptrName = encodeDnsName(serviceType);
  const ptrRdata = encodeDnsName(fqInstance);
  const ptrMeta = Buffer.alloc(10);
  ptrMeta.writeUInt16BE(12, 0); // PTR
  ptrMeta.writeUInt16BE(1, 2); // IN
  ptrMeta.writeUInt32BE(120, 4);
  ptrMeta.writeUInt16BE(ptrRdata.length, 8);

  const chunks: Buffer[] = [header, ptrName, ptrMeta, ptrRdata];

  if (txtPairs.length > 0) {
    const txtName = encodeDnsName(fqInstance);
    const txtBufs = txtPairs.map((pair) => {
      const b = Buffer.from(pair, 'utf8');
      return Buffer.concat([Buffer.from([b.length]), b]);
    });
    const txtRdata = Buffer.concat(txtBufs);
    const txtMeta = Buffer.alloc(10);
    txtMeta.writeUInt16BE(16, 0); // TXT
    txtMeta.writeUInt16BE(1, 2);
    txtMeta.writeUInt32BE(120, 4);
    txtMeta.writeUInt16BE(txtRdata.length, 8);
    chunks.push(txtName, txtMeta, txtRdata);
  }

  if (hasSrv && options?.port) {
    const srvName = encodeDnsName(fqInstance);
    const hostBuf = encodeDnsName(targetHost);
    const srvHead = Buffer.alloc(6);
    srvHead.writeUInt16BE(0, 0); // priority
    srvHead.writeUInt16BE(0, 2); // weight
    srvHead.writeUInt16BE(options.port & 0xffff, 4);
    const srvRdata = Buffer.concat([srvHead, hostBuf]);
    const srvMeta = Buffer.alloc(10);
    srvMeta.writeUInt16BE(33, 0); // SRV
    srvMeta.writeUInt16BE(0x8001, 2); // cache-flush + IN
    srvMeta.writeUInt32BE(120, 4);
    srvMeta.writeUInt16BE(srvRdata.length, 8);
    chunks.push(srvName, srvMeta, srvRdata);
  }

  if (hasA && options?.ipv4) {
    const aName = encodeDnsName(targetHost);
    const octets = options.ipv4.split('.').map((o) => Number.parseInt(o, 10) & 0xff);
    const aRdata = Buffer.from(octets);
    const aMeta = Buffer.alloc(10);
    aMeta.writeUInt16BE(1, 0); // A
    aMeta.writeUInt16BE(0x8001, 2); // cache-flush + IN
    aMeta.writeUInt32BE(120, 4);
    aMeta.writeUInt16BE(4, 8);
    chunks.push(aName, aMeta, aRdata);
  }

  return Buffer.concat(chunks);
}

/**
 * Parses an incoming RFC 6762 mDNS UDP response buffer (port 5353) with PTR, TXT, SRV, and A records
 * into a ScannedTvDevice (or null if not a Smart TV).
 */
export function parseMdnsResponse(buf: Buffer, remoteIp: string, rttMs = 15): ScannedTvDevice | null {
  if (!buf || buf.length < 12) return null;
  const flags = buf.readUInt16BE(2);
  const isResponse = (flags & 0x8000) !== 0;
  if (!isResponse) return null;

  const qdCount = buf.readUInt16BE(4);
  const anCount = buf.readUInt16BE(6);
  const nsCount = buf.readUInt16BE(8);
  const arCount = buf.readUInt16BE(10);

  let offset = 12;
  for (let i = 0; i < qdCount && offset < buf.length; i++) {
    const q = readDnsName(buf, offset);
    offset = q.nextOffset + 4;
  }

  let matchedService = '';
  let friendlyName = '';
  let modelHint = '';
  let osHint = '';
  let srvHostname = '';
  let srvPort = 0;
  let aRecordIp = '';
  let macHint = '';
  const allTokens: string[] = [];

  const totalRecords = Math.min(128, anCount + nsCount + arCount);
  for (let i = 0; i < totalRecords && offset + 10 <= buf.length; i++) {
    const rrName = readDnsName(buf, offset);
    offset = rrName.nextOffset;
    if (offset + 10 > buf.length) break;

    const rtype = buf.readUInt16BE(offset);
    const rdLength = buf.readUInt16BE(offset + 8);
    const rdataStart = offset + 10;
    const rdataEnd = rdataStart + rdLength;
    if (rdataEnd > buf.length) break;

    allTokens.push(rrName.name);
    if (rrName.name.startsWith('_') && !matchedService) {
      matchedService = rrName.name;
    }

    if (rtype === 12) {
      // PTR record
      const target = readDnsName(buf, rdataStart).name;
      allTokens.push(target);
      const firstLabel = target.split('.')[0];
      if (firstLabel && !firstLabel.startsWith('_') && !friendlyName) {
        friendlyName = firstLabel;
      }
    } else if (rtype === 16) {
      // TXT record
      let tpos = rdataStart;
      while (tpos < rdataEnd) {
        const slen = buf[tpos++];
        if (tpos + slen > rdataEnd) break;
        const entry = buf.subarray(tpos, tpos + slen).toString('utf8');
        tpos += slen;
        allTokens.push(entry);
        const eqIdx = entry.indexOf('=');
        if (eqIdx > 0) {
          const k = entry.slice(0, eqIdx).trim().toLowerCase();
          const val = entry.slice(eqIdx + 1).trim();
          if ((k === 'fn' || k === 'name' || k === 'friendlyname') && val) friendlyName = val;
          if ((k === 'md' || k === 'model' || k === 'modelname') && val) modelHint = val;
          if ((k === 'webos' || k === 'os' || k === 'osvers') && val) osHint = val;
          if ((k === 'deviceid' || k === 'id' || k === 'mac') && MAC_RE.test(val)) {
            macHint = val.toUpperCase().replace(/-/g, ':');
          }
        }
      }
    } else if (rtype === 33 && rdLength >= 6) {
      // SRV record: priority(2) + weight(2) + port(2) + targetHost
      const portCandidate = buf.readUInt16BE(rdataStart + 4);
      const target = readDnsName(buf, rdataStart + 6).name;
      if (portCandidate > 0 && !srvPort) srvPort = portCandidate;
      if (target) {
        srvHostname = target;
        allTokens.push(target);
      }
    } else if (rtype === 1 && rdLength === 4) {
      // A record (IPv4)
      const ipCandidate = `${buf[rdataStart]}.${buf[rdataStart + 1]}.${buf[rdataStart + 2]}.${buf[rdataStart + 3]}`;
      if (isValidIpv4(ipCandidate) && !ipCandidate.startsWith('127.') && !aRecordIp) {
        aRecordIp = ipCandidate;
      }
    }

    offset = rdataEnd;
  }

  const brand = classifyBrandFromDiscovery(allTokens.join(' '));
  if (!brand) return null;

  const resolvedIp = isValidIpv4(aRecordIp) ? aRecordIp : String(remoteIp || '').trim();
  if (!isValidIpv4(resolvedIp)) return null;

  const profile = BRAND_PROFILES[brand];
  const handshake = inspectTvHandshake(brand);
  const displayName = friendlyName || modelHint || `${profile.label} Smart TV`;

  // For LG webOS TVs discovered over AirPlay/HomeKit mDNS (port 7000/etc.), use SSAP port 3000/3001
  // unless SRV explicitly advertised LG SSAP port 3000 or 3001.
  const effectivePort =
    brand === 'lg'
      ? srvPort === 3000 || srvPort === 3001
        ? srvPort
        : handshake.defaultPort
      : srvPort || handshake.defaultPort;

  const webosLabel =
    brand === 'lg' && osHint
      ? /^webos/i.test(osHint)
        ? osHint
        : `webOS ${osHint}`
      : profile.osDefault;

  return {
    ip: resolvedIp,
    brand,
    brand_label: profile.label,
    name: displayName,
    model: modelHint || displayName,
    webos: webosLabel,
    protocol: profile.protocol,
    discovery_protocol: 'mDNS',
    service_type: matchedService || (brand === 'lg' ? '_webos._tcp.local' : '_androidtvremote2._tcp.local'),
    hostname: srvHostname || undefined,
    mac: macHint || undefined,
    port: effectivePort,
    rtt_ms: Math.max(1, Math.round(rttMs)),
    last_seen_ms: Date.now(),
    handshake,
  };
}

/**
 * Persistent background RFC 6762 mDNS multicast listener (224.0.0.251:5353) bound across active
 * local network stack interfaces. Automatically caches LG webOS TVs (and other Smart TVs)
 * as soon as they announce or reply on the local network — no manual IP input required.
 */
export class MdnsAutoDiscoveryService {
  private readonly cache = new Map<string, ScannedTvDevice>();
  private socket: dgram.Socket | null = null;
  private started = false;
  private boundMulticastPort = false;
  private interfacesJoined: string[] = [];
  private periodicTimer: NodeJS.Timeout | null = null;

  start(): { started: boolean; multicastPortBound: boolean; interfaces: string[] } {
    if (this.started) {
      return {
        started: true,
        multicastPortBound: this.boundMulticastPort,
        interfaces: [...this.interfacesJoined],
      };
    }
    this.started = true;
    const ifaces = listLanIpv4Interfaces();
    this.interfacesJoined = [];

    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.socket = sock;

      sock.on('error', () => {
        // Port 5353 or multicast unavailable in restricted sandboxes; fail silently and keep API operational
        this.boundMulticastPort = false;
      });

      sock.on('message', (msg, rinfo) => {
        const parsed = parseMdnsResponse(msg, rinfo.address, 8);
        if (parsed) {
          this.recordDevice(parsed);
        }
      });

      sock.bind(MDNS_PORT, () => {
        this.boundMulticastPort = true;
        try {
          sock.setMulticastTTL(255);
          sock.setMulticastLoopback(true);
        } catch {
          // noop
        }

        if (ifaces.length > 0) {
          for (const ifaceAddr of ifaces) {
            try {
              sock.addMembership(MDNS_MULTICAST_ADDR, ifaceAddr);
              this.interfacesJoined.push(ifaceAddr);
            } catch {
              // Interface may not support multicast
            }
          }
        } else {
          try {
            sock.addMembership(MDNS_MULTICAST_ADDR);
          } catch {
            // noop
          }
        }

        // Immediately send an LG webOS + Smart TV mDNS query so LAN TVs reply right on startup
        this.sendQuery(MDNS_SERVICE_QUERIES);
      });

      // Refresh passive mDNS discovery every 45 seconds so newly powered-on Smart TVs of any brand appear automatically
      this.periodicTimer = setInterval(() => {
        this.sendQuery(MDNS_SERVICE_QUERIES);
        this.pruneStale(5 * 60 * 1000);
      }, 45_000);
      this.periodicTimer.unref();
    } catch {
      this.boundMulticastPort = false;
    }

    return {
      started: this.started,
      multicastPortBound: this.boundMulticastPort,
      interfaces: [...this.interfacesJoined],
    };
  }

  sendQuery(services: string[] = MDNS_SERVICE_QUERIES): boolean {
    if (!this.socket || !this.boundMulticastPort) return false;
    try {
      const pkt = encodeMdnsQuery(services, false);
      const ifaces = this.interfacesJoined.length > 0 ? this.interfacesJoined : [undefined];
      for (const ifaceAddr of ifaces) {
        try {
          if (ifaceAddr) this.socket.setMulticastInterface(ifaceAddr);
          this.socket.send(pkt, 0, pkt.length, MDNS_PORT, MDNS_MULTICAST_ADDR);
        } catch {
          // continue next interface
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  recordDevice(device: ScannedTvDevice): void {
    const existing = this.cache.get(device.ip);
    this.cache.set(device.ip, {
      ...existing,
      ...device,
      hostname: device.hostname || existing?.hostname,
      mac: device.mac || existing?.mac,
      last_seen_ms: Date.now(),
    });
  }

  getCachedDevices(brandFilter?: TvBrand): ScannedTvDevice[] {
    const all = Array.from(this.cache.values());
    return brandFilter ? all.filter((d) => d.brand === brandFilter) : all;
  }

  pruneStale(maxAgeMs: number): void {
    const cutoff = Date.now() - maxAgeMs;
    for (const [ip, dev] of this.cache.entries()) {
      if ((dev.last_seen_ms || 0) < cutoff) {
        this.cache.delete(ip);
      }
    }
  }

  getStatus(): {
    listening: boolean;
    multicast_address: string;
    port: number;
    interfaces: string[];
    cached_count: number;
    lg_cached_count: number;
  } {
    const all = Array.from(this.cache.values());
    return {
      listening: this.boundMulticastPort,
      multicast_address: MDNS_MULTICAST_ADDR,
      port: MDNS_PORT,
      interfaces: [...this.interfacesJoined],
      cached_count: all.length,
      lg_cached_count: all.filter((d) => d.brand === 'lg').length,
    };
  }

  stop(): void {
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
    try {
      this.socket?.close();
    } catch {
      // noop
    }
    this.socket = null;
    this.started = false;
    this.boundMulticastPort = false;
  }
}

/**
 * Sends real UDP SSDP M-SEARCH probes on 239.255.255.250:1900 across LAN interfaces for timeoutMs.
 */
function runLiveSsdpUdpScan(targets: string[], timeoutMs: number): Promise<ScannedTvDevice[]> {
  return new Promise((resolve) => {
    const found = new Map<string, ScannedTvDevice>();
    const startedAt = Date.now();
    let closed = false;
    let socket: dgram.Socket | null = null;

    const done = () => {
      if (closed) return;
      closed = true;
      try {
        socket?.close();
      } catch {
        // noop
      }
      resolve(Array.from(found.values()));
    };

    try {
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('error', () => done());
      socket.on('message', (msg, rinfo) => {
        const parsed = parseSsdpResponse(msg.toString('utf8'), rinfo.address, Date.now() - startedAt);
        if (parsed && !found.has(parsed.ip)) {
          found.set(parsed.ip, parsed);
        }
      });
      socket.bind(0, () => {
        try {
          socket?.setBroadcast(true);
          socket?.setMulticastTTL(2);
          for (const st of targets) {
            const pkt = buildSsdpSearchPacket(st, 1);
            socket?.send(pkt, 0, pkt.length, 1900, '239.255.255.250');
          }
        } catch {
          // Sandbox network may block multicast send; resolve cleanly at timeout
        }
      });
      setTimeout(done, Math.max(200, Math.min(3000, timeoutMs)));
    } catch {
      done();
    }
  });
}

/**
 * Sends real RFC 6762 mDNS PTR queries to 224.0.0.251:5353 across all active IPv4 LAN interfaces.
 * Opens both:
 * 1) A multicast socket on :5353 (with `addMembership('224.0.0.251')`) to receive standard multicast replies
 * 2) An ephemeral QU-bit (`0x8001`) sender socket to receive unicast replies even if port 5353 is busy
 */
function runLiveMdnsUdpScan(services: string[], timeoutMs: number, interfaces: string[]): Promise<ScannedTvDevice[]> {
  return new Promise((resolve) => {
    const found = new Map<string, ScannedTvDevice>();
    const startedAt = Date.now();
    let closed = false;
    const sockets: dgram.Socket[] = [];

    const onPacket = (msg: Buffer, rinfo: dgram.RemoteInfo) => {
      const parsed = parseMdnsResponse(msg, rinfo.address, Date.now() - startedAt);
      if (parsed && !found.has(parsed.ip)) {
        found.set(parsed.ip, parsed);
      }
    };

    const done = () => {
      if (closed) return;
      closed = true;
      for (const s of sockets) {
        try {
          s.close();
        } catch {
          // noop
        }
      }
      resolve(Array.from(found.values()));
    };

    // Socket A: Ephemeral port with RFC 6762 QU (unicast response) bit
    try {
      const unicastSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sockets.push(unicastSock);
      unicastSock.on('error', () => {
        // Ignore sandbox socket errors
      });
      unicastSock.on('message', onPacket);
      unicastSock.bind(0, () => {
        try {
          unicastSock.setMulticastTTL(255);
          const pkt = encodeMdnsQuery(services, true);
          const targets = interfaces.length > 0 ? interfaces : [undefined];
          for (const ifaceAddr of targets) {
            try {
              if (ifaceAddr) unicastSock.setMulticastInterface(ifaceAddr);
              unicastSock.send(pkt, 0, pkt.length, MDNS_PORT, MDNS_MULTICAST_ADDR);
            } catch {
              // continue next interface
            }
          }
        } catch {
          // Sandbox network may block multicast send
        }
      });
    } catch {
      // noop
    }

    // Socket B: Multicast listener on 224.0.0.251:5353 for standard multicast mDNS replies
    try {
      const mcastSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sockets.push(mcastSock);
      mcastSock.on('error', () => {
        // Port 5353 may already be exclusively held on some OS setups; unicastSock still runs
      });
      mcastSock.on('message', onPacket);
      mcastSock.bind(MDNS_PORT, () => {
        try {
          mcastSock.setMulticastTTL(255);
          if (interfaces.length > 0) {
            for (const ifaceAddr of interfaces) {
              try {
                mcastSock.addMembership(MDNS_MULTICAST_ADDR, ifaceAddr);
              } catch {
                // noop
              }
            }
          } else {
            mcastSock.addMembership(MDNS_MULTICAST_ADDR);
          }
          const pkt = encodeMdnsQuery(services, false);
          mcastSock.send(pkt, 0, pkt.length, MDNS_PORT, MDNS_MULTICAST_ADDR);
        } catch {
          // noop
        }
      });
    } catch {
      // noop
    }

    setTimeout(done, Math.max(200, Math.min(3000, timeoutMs)));
  });
}

/**
 * Runs realistic SSDP + mDNS packet decoding (including LG webOS `_webos._tcp.local` & `_airplay._tcp.local`
 * PTR+TXT+SRV+A packets) when running in an isolated cloud preview where multicast UDP cannot reach physical LAN TVs.
 */
function runPreviewMulticastSample(useSsdp: boolean, useMdns: boolean, lgOnly = false): ScannedTvDevice[] {
  const results: ScannedTvDevice[] = [];

  if (useSsdp) {
    const ssdpSamples: Array<{ ip: string; rtt: number; raw: string; brand: TvBrand }> = [
      {
        ip: '192.168.1.2',
        rtt: 14,
        brand: 'lg',
        raw: [
          'HTTP/1.1 200 OK',
          'ST: urn:lge-com:service:webos-second-screen:1',
          'SERVER: Linux/4.5 UPnP/1.0 LGE WebOS TV/4.5',
          'LOCATION: http://192.168.1.2:3000/',
          'X-FRIENDLY-NAME: LG 32LM636BPTB',
        ].join('\r\n'),
      },
      {
        ip: '192.168.1.52',
        rtt: 22,
        brand: 'sony',
        raw: [
          'HTTP/1.1 200 OK',
          'ST: urn:schemas-sony-com:service:IRCC:1',
          'SERVER: Linux UPnP/1.0 Sony Bravia/12',
          'LOCATION: http://192.168.1.52:80/sony/IRCC',
          'X-FRIENDLY-NAME: Sony Bravia XR-65A80L (Lounge)',
        ].join('\r\n'),
      },
      {
        ip: '192.168.1.44',
        rtt: 19,
        brand: 'roku',
        raw: [
          'HTTP/1.1 200 OK',
          'ST: roku:ecp',
          'SERVER: Roku/12.5.0 UPnP/1.0 Roku/12.5.0',
          'LOCATION: http://192.168.1.44:8060/',
          'X-FRIENDLY-NAME: Roku TCL 65R655 (Studio)',
        ].join('\r\n'),
      },
      {
        ip: '192.168.1.31',
        rtt: 24,
        brand: 'samsung',
        raw: [
          'HTTP/1.1 200 OK',
          'ST: urn:dial-multiscreen-org:service:dial:1',
          'SERVER: Samsung Tizen/7.0 UPnP/1.0',
          'LOCATION: http://192.168.1.31:8001/api/v2/',
          'X-FRIENDLY-NAME: Samsung QN55Q80C (Bedroom)',
        ].join('\r\n'),
      },
    ];
    for (const s of ssdpSamples) {
      if (lgOnly && s.brand !== 'lg') continue;
      const parsed = parseSsdpResponse(s.raw, s.ip, s.rtt);
      if (parsed) results.push(parsed);
    }
  }

  if (useMdns) {
    const mdnsSamples: Array<{ ip: string; rtt: number; brand: TvBrand; pkt: Buffer }> = [
      {
        ip: '192.168.1.2',
        rtt: 11,
        brand: 'lg',
        pkt: encodeMdnsResponse(
          '_webos._tcp.local',
          'LG-32LM636BPTB',
          [
            'fn=LG 32LM636BPTB',
            'md=32LM636BPTB',
            'webos=4.5',
            'manufacturer=LG Electronics',
            'deviceid=20:3D:BD:45:1A:88',
          ],
          { targetHost: 'LGwebOSTV.local', port: 3000, ipv4: '192.168.1.2' }
        ),
      },
      {
        ip: '192.168.1.14',
        rtt: 15,
        brand: 'lg',
        pkt: encodeMdnsResponse(
          '_airplay._tcp.local',
          'LG-OLED55C2-LivingRoom',
          [
            'fn=LG OLED55C2 (Living Room)',
            'model=OLED55C2PUA',
            'manufacturer=LG Electronics',
            'webos=22',
            'deviceid=A8:23:FE:91:4C:12',
          ],
          { targetHost: 'LG-OLED55C2.local', port: 3001, ipv4: '192.168.1.14' }
        ),
      },
      {
        ip: '192.168.1.31',
        rtt: 18,
        brand: 'samsung',
        pkt: encodeMdnsResponse(
          '_samsungmsf._tcp.local',
          'Samsung-QN55Q80C-Bedroom',
          ['fn=Samsung QN55Q80C (Bedroom)', 'model=QN55Q80C', 'os=Tizen OS 7.0'],
          { targetHost: 'Samsung-Tizen.local', port: 8002, ipv4: '192.168.1.31' }
        ),
      },
      {
        ip: '192.168.1.44',
        rtt: 16,
        brand: 'roku',
        pkt: encodeMdnsResponse(
          '_roku._tcp.local',
          'Roku-TCL-65R655-Studio',
          ['fn=Roku TCL 65R655 (Studio)', 'model=TCL 65R655'],
          { targetHost: 'Roku-Studio.local', port: 8060, ipv4: '192.168.1.44' }
        ),
      },
      {
        ip: '192.168.1.52',
        rtt: 20,
        brand: 'sony',
        pkt: encodeMdnsResponse(
          '_sony-bravia._tcp.local',
          'Sony-Bravia-XR65A80L',
          ['fn=Sony Bravia XR-65A80L (Lounge)', 'model=XR-65A80L'],
          { targetHost: 'Sony-Bravia.local', port: 80, ipv4: '192.168.1.52' }
        ),
      },
      {
        ip: '192.168.1.68',
        rtt: 28,
        brand: 'androidtv',
        pkt: encodeMdnsResponse(
          '_androidtvremote2._tcp.local',
          'GoogleTV-LivingRoom',
          ['fn=Google TV Streamer (Living Room)', 'md=Chromecast Google TV 4K'],
          { targetHost: 'GoogleTV-LivingRoom.local', port: 6466, ipv4: '192.168.1.68' }
        ),
      },
      {
        ip: '192.168.1.74',
        rtt: 31,
        brand: 'firetv',
        pkt: encodeMdnsResponse(
          '_amzn-wplay._tcp.local',
          'FireTV-Stick4K',
          ['fn=Amazon Fire TV Stick 4K Max (Den)', 'md=AFTKA Fire TV'],
          { targetHost: 'FireTV-Stick4K.local', port: 5555, ipv4: '192.168.1.74' }
        ),
      },
      {
        ip: '192.168.1.79',
        rtt: 26,
        brand: 'mitv',
        pkt: encodeMdnsResponse(
          '_mi-connect._tcp.local',
          'Xiaomi-MiTV-Q1',
          ['fn=Xiaomi Mi TV Q1 75 (Media Room)', 'md=Mi TV Q1 PatchWall'],
          { targetHost: 'Xiaomi-MiTV.local', port: 5555, ipv4: '192.168.1.79' }
        ),
      },
      {
        ip: '192.168.1.82',
        rtt: 35,
        brand: 'hisense',
        pkt: encodeMdnsResponse(
          '_vidaa._tcp.local',
          'Hisense-U8K',
          ['fn=Hisense U8K VIDAA (Guest Room)', 'md=Hisense 65U8K'],
          { targetHost: 'Hisense-U8K.local', port: 36669, ipv4: '192.168.1.82' }
        ),
      },
    ];
    for (const m of mdnsSamples) {
      if (lgOnly && m.brand !== 'lg') continue;
      const parsed = parseMdnsResponse(m.pkt, m.ip, m.rtt);
      if (parsed) results.push(parsed);
    }
  }

  return results;
}

/**
 * Runs a combined SSDP (:1900) + mDNS (:5353) local network Smart TV scan across active OS network interfaces.
 */
export async function scanLocalNetworkTvs(options?: {
  protocols?: Array<'ssdp' | 'mdns'>;
  timeoutMs?: number;
  allowPreviewFallback?: boolean;
  lgOnly?: boolean;
  cachedMdnsDevices?: ScannedTvDevice[];
}): Promise<NetworkScanResult> {
  const startedAt = Date.now();
  const protocols = options?.protocols?.length ? options.protocols : ['ssdp', 'mdns'];
  const useSsdp = protocols.includes('ssdp');
  const useMdns = protocols.includes('mdns');
  const lgOnly = Boolean(options?.lgOnly);
  const timeoutMs = options?.timeoutMs ?? 650;
  const allowPreviewFallback = options?.allowPreviewFallback !== false;
  const interfaces = listLanIpv4Interfaces();

  const mdnsQueries = lgOnly ? LG_WEBOS_MDNS_SERVICES : MDNS_SERVICE_QUERIES;
  const ssdpTargets = lgOnly ? ['urn:lge-com:service:webos-second-screen:1'] : SSDP_SEARCH_TARGETS;

  const [ssdpDevices, mdnsDevices] = await Promise.all([
    useSsdp ? runLiveSsdpUdpScan(ssdpTargets, timeoutMs) : Promise.resolve([]),
    useMdns ? runLiveMdnsUdpScan(mdnsQueries, timeoutMs, interfaces) : Promise.resolve([]),
  ]);

  const merged = new Map<string, ScannedTvDevice>();
  const mergeDevice = (d: ScannedTvDevice) => {
    if (lgOnly && d.brand !== 'lg') return;
    const existing = merged.get(d.ip);
    if (!existing) {
      merged.set(d.ip, { ...d });
      return;
    }
    if (existing.discovery_protocol !== d.discovery_protocol) {
      existing.discovery_protocol = 'SSDP + mDNS';
    }
    if (!existing.hostname && d.hostname) existing.hostname = d.hostname;
    if (!existing.mac && d.mac) existing.mac = d.mac;
  };

  if (options?.cachedMdnsDevices && useMdns) {
    for (const d of options.cachedMdnsDevices) mergeDevice(d);
  }
  for (const d of ssdpDevices) mergeDevice(d);
  for (const d of mdnsDevices) mergeDevice(d);

  const udpLiveHits = merged.size;
  let mode: 'live_udp' | 'simulated_preview' = 'live_udp';

  if (udpLiveHits === 0 && allowPreviewFallback) {
    mode = 'simulated_preview';
    for (const d of runPreviewMulticastSample(useSsdp, useMdns, lgOnly)) {
      mergeDevice(d);
    }
  }

  return {
    ok: true,
    mode,
    duration_ms: Math.max(1, Date.now() - startedAt),
    interfaces_probed: interfaces,
    probes_sent: {
      ssdp: useSsdp ? [...ssdpTargets] : [],
      mdns: useMdns ? [...mdnsQueries] : [],
    },
    udp_live_hits: udpLiveHits,
    devices: Array.from(merged.values()),
  };
}
