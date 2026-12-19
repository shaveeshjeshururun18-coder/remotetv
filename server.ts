import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VirtualLgTvController, sanitizeFilename } from './src/tvState.ts';
import { UniversalTvBridge } from './src/universalBridge.ts';
import { MdnsAutoDiscoveryService, scanLocalNetworkTvs } from './src/networkScanner.ts';
import { buildUniversalPointerDispatch, resolveBrandPointerProfile, type UniversalPointerMode } from './src/universalPointer.ts';
import {
  MAX_CHUNK_BYTES,
  ResumableMediaStore,
  buildMediaCastPlan,
  parseByteRange,
  renderResilientMediaViewerHtml,
} from './src/mediaCastEngine.ts';
import {
  normalizeActionToTvCommand,
  tvCommandToActionPayload,
} from './src/protocols/index.ts';
import {
  getHiddenFeaturesForBrand,
  getTvFeatureCapabilities,
} from './src/tvFeatureCapabilities.ts';
import {
  MAX_MIRROR_FRAME_BYTES,
  MIRROR_MJPEG_BOUNDARY,
  ScreenMirrorManager,
  renderMirrorReceiverHtml,
} from './src/screenMirror.ts';
import {
  diagnoseTvConnection,
  getLocalLanIpv4Addresses,
  isValidIpv4,
  normalizeMacAddress,
  resolveHealedIp,
  sendSmartWakePackets,
} from './src/connectionResilience.ts';
import { buildIrSignal, listIrBrandSummaries } from './src/irBlasterCodes.ts';
import { isValidWebhookUrl } from './src/universalHub.ts';
import { AndroidTvRemoteV2Manager } from './src/androidTvRemoteV2.ts';
import { dispatchDlnaCast, buildDlnaTransportActionEnvelope } from './src/dlnaMediaCast.ts';
import { dispatchChannelTuneSequence } from './src/tvChannelDispatch.ts';
import { parseVoiceCommand } from './src/voiceCommandParser.ts';
import {
  BrandProStudioController,
  getDynamicAppsForBrand,
  getLiveChannelsForBrand,
  renderTvSnapshotSvg,
} from './src/brandProStudio.ts';
import {
  inferKeyboardFieldHints,
  parseUniversalTvImeEvent,
} from './src/tvKeyboardSync.ts';
import {
  SessionTokenManager,
  SlidingWindowRateLimiter,
  extractBearerToken,
  isSameOriginBootstrapRequest,
  parseAllowedOriginsEnv,
  redactSensitiveData,
  resolveAllowedOrigin,
  resolveBindHost,
  resolveTrustProxySetting,
  resolveTrustedClientIp,
} from './src/serverSecurity.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_HOST = process.env.LGTV_HOST || '192.168.1.2';
const REMOTE_HTML_PATH = path.join(__dirname, 'remote.html');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MEDIA_DIR = path.join(__dirname, 'media_shared');

const tv = new VirtualLgTvController({ host: DEFAULT_HOST, port: PORT });
const bridge = new UniversalTvBridge();
const mediaStore = new ResumableMediaStore(MEDIA_DIR);
const mirrorManager = new ScreenMirrorManager();
const androidV2Manager = new AndroidTvRemoteV2Manager();
const brandProController = new BrandProStudioController();
const savedMacByIp = new Map<string, string>([
  ['192.168.1.2', 'A8:23:FE:4D:91:02'],
  ['192.168.1.14', 'A8:23:FE:88:C2:14'],
  ['192.168.1.31', 'CC:4B:73:2A:55:31'],
  ['192.168.1.44', 'D8:31:34:19:08:44'],
  ['192.168.1.52', 'FC:F1:52:77:01:52'],
]);
const mdnsDiscovery = new MdnsAutoDiscoveryService();
mdnsDiscovery.start();

const app = express();
app.disable('x-powered-by');
const trustProxyConfig = resolveTrustProxySetting();
app.set('trust proxy', trustProxyConfig.value);
app.use(express.json({ limit: '1mb' }));

const allowedOrigins = parseAllowedOriginsEnv();
const tokenManager = new SessionTokenManager();
const apiRateLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 300 });
const sensitiveRateLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 45 });

function getClientIp(req: express.Request): string {
  return resolveTrustedClientIp(req);
}

function getTrustedForwardedHost(req: express.Request): string | undefined {
  if (!trustProxyConfig.enabled) return undefined;
  return typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined;
}

const REMOTE_UI_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.gstatic.com/firebasejs/ https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://*.gstatic.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
  "frame-src 'self' https://*.firebaseapp.com https://*.google.com",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

let cachedRemoteHtml: { mtimeMs: number; content: string } | null = null;
function loadRemoteHtmlTemplate(): string {
  const stat = fs.statSync(REMOTE_HTML_PATH);
  if (cachedRemoteHtml && cachedRemoteHtml.mtimeMs === stat.mtimeMs) {
    return cachedRemoteHtml.content;
  }
  const content = fs.readFileSync(REMOTE_HTML_PATH, 'utf8');
  cachedRemoteHtml = { mtimeMs: stat.mtimeMs, content };
  return content;
}

// Baseline security headers & strict origin allowlist (never wildcard CORS on /api/*)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), usb=()');

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (origin) {
    const allowedOrigin = resolveAllowedOrigin({
      origin,
      host: req.headers.host,
      forwardedHost: getTrustedForwardedHost(req),
      extraAllowedOrigins: allowedOrigins,
    });
    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, Range, X-RemoteTV-Token, X-RemoteTV-Bootstrap, X-RemoteTV-Bootstrap-Nonce, X-Upload-Id, X-Chunk-Index'
      );
      res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
    } else if (req.path.startsWith('/api/')) {
      if (req.method === 'OPTIONS') {
        res.status(403).json({ ok: false, error: 'CORS origin not allowed.' });
        return;
      }
    }
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Reject GET on /api/auth/session so browser bootstrap always uses POST with validated Origin + nonce
app.get('/api/auth/session', (_req, res) => {
  res.setHeader('Allow', 'POST');
  res.status(405).json({
    ok: false,
    error: 'Use POST /api/auth/session with a validated app origin and single-use page bootstrap nonce.',
  });
});

// Same-origin browser session bootstrap endpoint (POST + validated Origin/Referer + single-use nonce)
app.post('/api/auth/session', (req, res) => {
  const ip = getClientIp(req);
  const rl = sensitiveRateLimiter.check(`auth:${ip}`);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    res.status(429).json({ ok: false, error: 'Too many session requests. Please retry shortly.' });
    return;
  }

  const bootstrapNonce =
    typeof req.headers['x-remotetv-bootstrap-nonce'] === 'string'
      ? req.headers['x-remotetv-bootstrap-nonce']
      : typeof req.body?.nonce === 'string'
        ? req.body.nonce
        : undefined;

  const guard = isSameOriginBootstrapRequest(
    {
      origin: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
      referer: typeof req.headers.referer === 'string' ? req.headers.referer : undefined,
      host: req.headers.host,
      forwardedHost: getTrustedForwardedHost(req),
      secFetchSite: typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'] : undefined,
      bootstrapHeader: typeof req.headers['x-remotetv-bootstrap'] === 'string' ? req.headers['x-remotetv-bootstrap'] : undefined,
      bootstrapNonce,
    },
    allowedOrigins
  );
  if (!guard.ok) {
    res.status(403).json({ ok: false, error: guard.reason });
    return;
  }

  if (!tokenManager.consumeBootstrapNonce(bootstrapNonce)) {
    res.status(403).json({
      ok: false,
      error: 'Invalid, expired, or already-used page bootstrap nonce. Reload the app to obtain a fresh nonce.',
    });
    return;
  }

  const issued = tokenManager.issueSession();
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({
    ok: true,
    token: issued.token,
    expiresAt: issued.expiresAt,
  });
});

// Authenticated session refresh endpoint for long-lived browser tabs (requires valid current Bearer token)
app.post('/api/auth/refresh', (req, res) => {
  const ip = getClientIp(req);
  const rl = sensitiveRateLimiter.check(`auth:${ip}`);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    res.status(429).json({ ok: false, error: 'Too many refresh requests. Please retry shortly.' });
    return;
  }

  const currentToken = extractBearerToken({
    authorization: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    'x-remotetv-token': typeof req.headers['x-remotetv-token'] === 'string' ? req.headers['x-remotetv-token'] : undefined,
  });
  if (!currentToken || !tokenManager.verifyToken(currentToken)) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="RemoteTV"');
    res.status(401).json({ ok: false, error: 'Valid existing Bearer token required to refresh session.' });
    return;
  }

  const issued = tokenManager.issueSession();
  tokenManager.revokeSession(currentToken);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.json({
    ok: true,
    token: issued.token,
    expiresAt: issued.expiresAt,
  });
});

// Mandatory authentication, rate limiting, and secret redaction for all /api/* routes
const PUBLIC_API_PREFIXES = ['/api/icon/', '/api/mirror/stream/', '/api/mirror/snapshot/'];
const SENSITIVE_API_PREFIXES = ['/api/bridge/pair', '/api/bridge/handshake', '/api/media/upload', '/api/android-v2/pair'];

app.use('/api', (req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');

  const fullPath = `/api${req.path}`;
  if (PUBLIC_API_PREFIXES.some((prefix) => fullPath.startsWith(prefix))) {
    next();
    return;
  }

  // Reject disallowed cross-origin API requests explicitly
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (origin) {
    const allowedOrigin = resolveAllowedOrigin({
      origin,
      host: req.headers.host,
      forwardedHost: getTrustedForwardedHost(req),
      extraAllowedOrigins: allowedOrigins,
    });
    if (!allowedOrigin) {
      res.status(403).json({ ok: false, error: 'Cross-origin API access denied.' });
      return;
    }
  }

  const ip = getClientIp(req);
  const isSensitive = SENSITIVE_API_PREFIXES.some((prefix) => fullPath.startsWith(prefix));
  const rateCheck = isSensitive ? sensitiveRateLimiter.check(`sens:${ip}`) : apiRateLimiter.check(`api:${ip}`);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
    res.status(429).json({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
    return;
  }

  const token = extractBearerToken({
    authorization: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    'x-remotetv-token': typeof req.headers['x-remotetv-token'] === 'string' ? req.headers['x-remotetv-token'] : undefined,
  });

  if (!tokenManager.verifyToken(token)) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="RemoteTV"');
    res.status(401).json({
      ok: false,
      error: 'Authentication required. Provide a valid Bearer token or refresh the RemoteTV session.',
    });
    return;
  }

  // Redact any accidental credential echoes from JSON API responses
  // (preserve ephemeral mirror stream token on /api/mirror/start while still redacting nested pairing secrets)
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (fullPath === '/api/mirror/start' && body && typeof body === 'object' && !Array.isArray(body)) {
      const record = body as Record<string, unknown>;
      const safe = redactSensitiveData(record);
      if (typeof record.token === 'string') {
        safe.token = record.token;
      }
      return origJson(safe);
    }
    return origJson(redactSensitiveData(body));
  }) as typeof res.json;

  next();
});

app.get('/sw.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(path.join(PUBLIC_DIR, 'sw.js'));
});

app.use(express.static(PUBLIC_DIR, { maxAge: '1d' }));
app.use('/src/assets/images', express.static(path.join(__dirname, 'src', 'assets', 'images'), { maxAge: '7d' }));

app.get('/', (_req, res) => {
  const { nonce } = tokenManager.issueBootstrapNonce();
  const template = loadRemoteHtmlTemplate();
  const nonceMeta = `<meta name="remotetv-bootstrap" content="${nonce}">`;
  const html = template.includes('<meta name="remotetv-bootstrap"')
    ? template.replace(/<meta name="remotetv-bootstrap"[^>]*>/i, nonceMeta)
    : template.replace('<head>', `<head>\n    ${nonceMeta}`);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Content-Security-Policy', REMOTE_UI_CSP);
  res.send(html);
});

app.get('/firebase-applet-config.json', (_req, res) => {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    res.status(404).json({ error: 'Firebase configuration not found.' });
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(cfgPath);
});

app.get('/favicon.ico', (_req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.sendFile(path.join(PUBLIC_DIR, 'icon.svg'));
});

app.get('/manifest.json', (_req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.json({
    id: '/',
    name: 'SSJ Click — LG TV Remote',
    short_name: 'SSJ Click',
    description: 'macOS & mobile remote control for LG webOS Smart TVs with Spotlight, Air Mouse, and Pro Calibration.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f8fafc',
    theme_color: '#f8fafc',
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  });
});

app.get('/api/state', (_req, res) => {
  const snap = tv.snapshot();
  const inv = bridge.getInventory(tv.listTvs().tvs);
  res.json({
    ...snap,
    capabilities: getTvFeatureCapabilities(snap.brand),
    hidden_features: getHiddenFeaturesForBrand(snap.brand),
    bridge: bridge.getStatus(snap.host, snap.brand),
    pairing_summary: inv.summary,
  });
});

app.get('/api/meta', (_req, res) => {
  res.json(tv.getMeta());
});

app.get('/api/tvs', (_req, res) => {
  for (const dev of mdnsDiscovery.getCachedDevices()) {
    const status = bridge.getStatus(dev.ip, dev.brand);
    tv.upsertScannedTv({
      ip: dev.ip,
      brand: dev.brand,
      name: dev.name,
      model: dev.model,
      webos: dev.webos,
      discovery_protocol: dev.discovery_protocol,
      service_type: dev.service_type,
      hostname: dev.hostname,
      port: dev.port,
      mac: dev.mac,
      rtt_ms: dev.rtt_ms,
      paired: Boolean(status.paired),
    });
  }
  res.json({
    ...tv.listTvs(),
    mdns: mdnsDiscovery.getStatus(),
  });
});

async function handleMdnsDiscover(req: express.Request, res: express.Response) {
  const source = req.method === 'POST' ? req.body || {} : req.query || {};
  const rawLgOnly = source.lgOnly ?? source.lg_only;
  const lgOnly = rawLgOnly === undefined ? false : String(rawLgOnly) === 'true';
  const rawTimeout = Number(source.timeoutMs ?? source.timeout_ms ?? 550);
  const timeoutMs = Number.isFinite(rawTimeout) ? Math.max(200, Math.min(2500, rawTimeout)) : 550;

  const scan = await scanLocalNetworkTvs({
    protocols: ['mdns'],
    timeoutMs,
    lgOnly,
    cachedMdnsDevices: mdnsDiscovery.getCachedDevices(lgOnly ? 'lg' : undefined),
  });

  for (const dev of scan.devices) {
    mdnsDiscovery.recordDevice(dev);
    const status = bridge.getStatus(dev.ip, dev.brand);
    tv.upsertScannedTv({
      ip: dev.ip,
      brand: dev.brand,
      name: dev.name,
      model: dev.model,
      webos: dev.webos,
      discovery_protocol: dev.discovery_protocol,
      service_type: dev.service_type,
      hostname: dev.hostname,
      port: dev.port,
      mac: dev.mac,
      rtt_ms: dev.rtt_ms,
      paired: Boolean(status.paired),
    });
  }

  bridge.addPairingLog({
    level: 'info',
    category: 'scan',
    brand: lgOnly ? 'lg' : 'all',
    message: `mDNS auto-discovery (:5353) found ${scan.devices.length} ${lgOnly ? 'LG webOS' : 'Smart'} TV(s) in ${scan.duration_ms}ms.`,
    detail: `Interfaces: ${scan.interfaces_probed.join(', ') || 'default'} · ${scan.mode === 'live_udp' ? 'Live UDP multicast' : 'Simulated LAN preview'}`,
  });

  res.json({
    ...scan,
    mdns: mdnsDiscovery.getStatus(),
    tvs: tv.listTvs().tvs,
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
}

app.get('/api/mdns/discover', (req, res) => {
  void handleMdnsDiscover(req, res);
});

app.post('/api/mdns/discover', (req, res) => {
  void handleMdnsDiscover(req, res);
});

app.get('/api/bridge/inventory', (_req, res) => {
  res.json(bridge.getInventory(tv.listTvs().tvs));
});

app.post('/api/bridge/scan', async (req, res) => {
  const body = req.body || {};
  const rawProtocols = Array.isArray(body.protocols) ? body.protocols : ['ssdp', 'mdns'];
  const protocols = rawProtocols.filter((p: unknown): p is 'ssdp' | 'mdns' => p === 'ssdp' || p === 'mdns');
  const timeoutMs = typeof body.timeoutMs === 'number' ? Math.max(200, Math.min(2500, body.timeoutMs)) : 550;

  const scan = await scanLocalNetworkTvs({
    protocols: protocols.length ? protocols : ['ssdp', 'mdns'],
    timeoutMs,
    cachedMdnsDevices: mdnsDiscovery.getCachedDevices(),
  });

  for (const dev of scan.devices) {
    if (dev.discovery_protocol.includes('mDNS')) {
      mdnsDiscovery.recordDevice(dev);
    }
    const status = bridge.getStatus(dev.ip, dev.brand);
    tv.upsertScannedTv({
      ip: dev.ip,
      brand: dev.brand,
      name: dev.name,
      model: dev.model,
      webos: dev.webos,
      discovery_protocol: dev.discovery_protocol,
      service_type: dev.service_type,
      hostname: dev.hostname,
      port: dev.port,
      mac: dev.mac,
      rtt_ms: dev.rtt_ms,
      paired: Boolean(status.paired),
    });
  }

  const usedProtocols = protocols.length ? protocols : (['ssdp', 'mdns'] as const);
  bridge.addPairingLog({
    level: 'info',
    category: 'scan',
    brand: 'all',
    message: `Network scan (${usedProtocols.join('+').toUpperCase()}) found ${scan.devices.length} Smart TVs in ${scan.duration_ms}ms.`,
    detail: `Mode: ${scan.mode === 'live_udp' ? 'Live LAN UDP multicast' : 'Simulated LAN preview'}`,
  });

  res.json({
    ...scan,
    mdns: mdnsDiscovery.getStatus(),
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
});

app.get('/api/bridge/status', (req, res) => {
  const snap = tv.snapshot();
  const ip = typeof req.query.ip === 'string' && req.query.ip.trim() ? req.query.ip.trim() : snap.host;
  const brand =
    typeof req.query.brand === 'string' && req.query.brand.trim()
      ? (req.query.brand.trim() as typeof snap.brand)
      : snap.brand;
  res.json(bridge.getStatus(ip, brand));
});

app.post('/api/bridge/handshake/initiate', async (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const ip = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const adbPort = body.adbPort !== undefined ? Number(body.adbPort) : undefined;

  const result = await bridge.initiateHandshake({ ip, brand, adbPort });
  if (!result.ok) {
    res.status(result.status || 400).json({
      ...result,
      pairing_logs: bridge.getPairingLogs({ limit: 50 }),
    });
    return;
  }

  // Ensure the TV is tracked in knownTvs (unpaired until credentials are verified)
  const existing = tv.listTvs().tvs.find((t) => t.ip === ip);
  if (!existing) {
    tv.discover(ip, false, result.handshake?.brand || brand);
    tv.setTvPaired(ip, false, result.handshake?.brand || brand);
  }

  res.json({
    ...result,
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
});

app.post('/api/bridge/pair', async (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const ip = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;

  const result = await bridge.pairTv({
    ip,
    brand,
    psk: typeof body.psk === 'string' ? body.psk : undefined,
    pin: typeof body.pin === 'string' ? body.pin : undefined,
    adbPort: body.adbPort !== undefined ? Number(body.adbPort) : undefined,
    token: typeof body.token === 'string' ? body.token : undefined,
  });

  if (!result.ok || !result.brand) {
    res.status(result.status || 400).json({
      ...result,
      pairing_logs: bridge.getPairingLogs({ limit: 50 }),
    });
    return;
  }

  const pairedBrand = result.brand;
  tv.discover(ip, true, pairedBrand);
  tv.setTvPaired(ip, true, pairedBrand);

  const nextSnap = tv.snapshot();
  res.json({
    ...result,
    state: nextSnap,
    bridge: bridge.getStatus(ip, pairedBrand),
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
});

app.post('/api/bridge/disconnect', (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const ip = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const result = bridge.disconnectTv(ip);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  tv.setTvPaired(ip, false, brand);
  res.json({
    ...result,
    bridge: bridge.getStatus(ip, brand as typeof snap.brand),
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
});

app.post('/api/bridge/heartbeat', async (req, res) => {
  const body = req.body || {};
  const timeoutMs = body.timeoutMs !== undefined ? Number(body.timeoutMs) : 400;
  const ips = Array.isArray(body.ips)
    ? body.ips.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
    : undefined;

  if (body.simulateOffline && typeof body.simulateOffline === 'object') {
    for (const [ip, offline] of Object.entries(body.simulateOffline)) {
      bridge.setSimulatedOffline(ip, Boolean(offline));
    }
  }

  const hb = await bridge.runHeartbeat(tv.listTvs().tvs, {
    timeoutMs,
    ips,
    manual: Boolean(body.manual),
  });
  const snap = tv.snapshot();
  res.json({
    ...hb,
    bridge: bridge.getStatus(snap.host, snap.brand),
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
});

app.get('/api/bridge/logs', (req, res) => {
  const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
  const ip = typeof req.query.ip === 'string' && req.query.ip.trim() ? req.query.ip.trim() : undefined;
  const rawLevel = typeof req.query.level === 'string' ? req.query.level.trim() : '';
  const level = ['info', 'debug', 'success', 'warn', 'error'].includes(rawLevel)
    ? (rawLevel as 'info' | 'debug' | 'success' | 'warn' | 'error')
    : undefined;
  res.json({
    ok: true,
    logs: bridge.getPairingLogs({ limit, ip, level }),
  });
});

app.post('/api/bridge/logs/clear', (_req, res) => {
  bridge.clearPairingLogs();
  res.json({
    ok: true,
    logs: [],
  });
});

app.post('/api/bridge/mode', (req, res) => {
  const enabled = Boolean(req.body && (req.body.live_lan ?? req.body.enabled));
  bridge.setLiveLanEnabled(enabled);
  const snap = tv.snapshot();
  res.json({
    ok: true,
    live_lan: bridge.isLiveLanEnabled(),
    bridge: bridge.getStatus(snap.host, snap.brand),
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
});

app.post('/api/discover', (req, res) => {
  const body = req.body || {};
  const host = typeof body.host === 'string' ? body.host : '';
  const pair = Boolean(body.pair);
  const brand = typeof body.brand === 'string' ? body.brand : undefined;
  const disc = tv.discover(host, pair, brand);
  const snap = tv.snapshot();
  const bridgeStatus = bridge.getStatus(snap.host, snap.brand);
  // If this TV requires an encrypted handshake and isn't paired via the bridge yet, keep paired=false so Pairing Manager triggers
  if (bridgeStatus.requires_encrypted_handshake && !bridgeStatus.paired) {
    tv.setTvPaired(snap.host, false, snap.brand);
  }
  res.json({
    ...disc,
    bridge: bridgeStatus,
    inventory: bridge.getInventory(tv.listTvs().tvs),
  });
});

app.get('/api/icon/:app_id', (req, res) => {
  const appId = String(req.params.app_id || '');
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(tv.renderAppIconSvg(appId));
});

app.get('/api/screen', (_req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.send(tv.renderScreenPreviewSvg());
});

// ============================================================================
// MODULAR TV COMMUNICATION PROTOCOL ABSTRACTION API
// ============================================================================
app.get('/api/protocols', (_req, res) => {
  const registry = bridge.getProtocolRegistry();
  const adapters = registry.listAdapters().map((adapter) => ({
    ...adapter,
    ui_capabilities: getTvFeatureCapabilities(adapter.supportedBrands[0] || adapter.id),
  }));
  res.json({
    ok: true,
    adapters,
    supported_brands: registry.listSupportedBrands(),
  });
});

app.post('/api/protocols/encode', (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const ip = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const rawCommand = body.command && typeof body.command === 'object' ? body.command : body;
  const command = normalizeActionToTvCommand(rawCommand);
  const frame = bridge.encodeCommand(ip, brand, command);
  res.json({
    ok: true,
    brand,
    ip,
    command,
    frame,
  });
});

app.post('/api/protocols/dispatch', async (req, res) => {
  const body = req.body || {};
  const beforeSnap = tv.snapshot();
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : beforeSnap.brand;
  const ip = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : beforeSnap.host;
  const rawCommand = body.command && typeof body.command === 'object' ? body.command : body;
  const command = normalizeActionToTvCommand(rawCommand);
  const actionPayload = tvCommandToActionPayload(command);

  const beforePlaying =
    beforeSnap.last_key === 'PLAY'
      ? true
      : beforeSnap.last_key === 'PAUSE' || beforeSnap.last_key === 'STOP'
        ? false
        : undefined;
  const dispatch = await bridge.dispatchStandardCommand(ip, brand, command, {
    muted: beforeSnap.muted,
    playing: beforePlaying,
    volume: beforeSnap.volume,
  });
  const stateRes = dispatch.ok ? tv.applyAction(actionPayload) : { ok: false, error: dispatch.liveError || 'Unsupported command' };
  const status = dispatch.ok ? 200 : dispatch.status === 'unsupported' ? 422 : 400;
  res.status(status).json({
    ok: dispatch.ok,
    status: dispatch.status,
    brand: dispatch.brand,
    ip,
    command,
    dispatch,
    frame: dispatch.frame,
    tv_action: stateRes,
    state: tv.snapshot(),
  });
});

app.post('/api/action', async (req, res) => {
  const payload = req.body || {};
  const beforeSnap = tv.snapshot();
  const beforePlaying =
    beforeSnap.last_key === 'PLAY'
      ? true
      : beforeSnap.last_key === 'PAUSE' || beforeSnap.last_key === 'STOP'
        ? false
        : undefined;
  const result = tv.applyAction(payload);
  const status = result.status || (result.ok ? 200 : 400);
  const snap = tv.snapshot();
  const bridgeRes = result.ok
    ? await bridge.dispatchAction(snap.host, snap.brand, payload, {
        muted: beforeSnap.muted,
        playing: beforePlaying,
        volume: beforeSnap.volume,
      })
    : undefined;
  res.status(status).json({
    ...result,
    bridge: bridgeRes,
    bridge_status: bridge.getStatus(snap.host, snap.brand),
  });
});

app.post('/api/mouse', async (req, res) => {
  const payload = req.body || {};
  const result = tv.applyMouse(payload);
  const status = result.status || (result.ok ? 200 : 400);
  if (!result.ok) {
    res.status(status).json(result);
    return;
  }
  const snap = tv.snapshot();
  const mode = (payload.mode === 'cursor' || payload.mode === 'swipe' ? payload.mode : 'auto') as UniversalPointerMode;
  const profile = resolveBrandPointerProfile(snap.brand, mode);
  const dispatched = buildUniversalPointerDispatch(
    snap.brand,
    mode,
    payload,
    result.x ?? 960,
    result.y ?? 540
  );
  const bridgeRes = dispatched.bridgeAction
    ? await bridge.dispatchAction(snap.host, snap.brand, dispatched.bridgeAction)
    : undefined;
  res.status(status).json({
    ...result,
    transport: dispatched.transport,
    effective_mode: dispatched.effectiveMode,
    pointer_profile: profile,
    command_summary: dispatched.commandSummary,
    bridge: bridgeRes,
  });
});

app.post('/api/notify', (req, res) => {
  const text = String((req.body && req.body.text) || '');
  res.json(tv.sendNotification(text));
});

app.post('/api/notify_setting', (req, res) => {
  const enabled = Boolean(req.body && req.body.enabled);
  res.json(tv.setNotifyEnabled(enabled));
});

// ============================================================================
// AUTO-KEYBOARD TV IME FOCUS EVENT ENDPOINT (YouTube / Browser / Apps)
// ============================================================================
app.post('/api/ime/event', (req, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const snapBefore = tv.snapshot();
  const appId = typeof body.app_id === 'string' && body.app_id.trim()
    ? body.app_id.trim()
    : typeof body.app === 'string' && body.app.trim()
      ? body.app.trim()
      : snapBefore.app_id;

  const parsedIme = parseUniversalTvImeEvent(body, appId);
  const focused = parsedIme
    ? parsedIme.focused
    : Boolean(body.focused ?? body.active ?? false);
  const contentType = parsedIme
    ? parsedIme.contentType
    : typeof body.contentType === 'string'
      ? body.contentType
      : undefined;
  const source =
    body.source === 'manual' || body.source === 'app_search'
      ? body.source
      : 'tv_auto';

  const nextState = tv.setImeFocus(focused, {
    contentType,
    source,
    appId: appId !== snapBefore.app_id ? appId : undefined,
  });
  const hints = inferKeyboardFieldHints(
    nextState.app_id,
    nextState.ime_app_title,
    nextState.ime_content_type
  );

  res.json({
    ok: true,
    ime_active: nextState.ime_active,
    ime_session_id: nextState.ime_session_id,
    ime_content_type: nextState.ime_content_type,
    hints,
    state: nextState,
  });
});

app.get('/apk', (_req, res) => {
  const apkPath = path.join(__dirname, 'LG-TV-Remote.apk');
  if (fs.existsSync(apkPath)) {
    res.setHeader('Content-Disposition', 'attachment; filename="LG-TV-Remote.apk"');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.sendFile(apkPath);
    return;
  }
  res.status(404).send('APK not found in workspace');
});

app.get('/LG-TV-Remote.apk', (_req, res) => {
  res.redirect('/apk');
});

// ============================================================================
// RESUMABLE CHUNKED MEDIA UPLOAD & DIRECT SMART TV CASTING API
// ============================================================================
app.get('/api/media/list', (_req, res) => {
  res.json({ ok: true, items: mediaStore.listMedia(), quota: mediaStore.getQuotaStatus() });
});

app.post('/api/media/upload/init', (req, res) => {
  const body = req.body || {};
  const result = mediaStore.initUpload({
    filename: String(body.filename || ''),
    totalSize: Number(body.totalSize || 0),
    chunkSize: body.chunkSize !== undefined ? Number(body.chunkSize) : undefined,
    uploadId: typeof body.uploadId === 'string' ? body.uploadId.trim() : undefined,
  });
  if (!result.ok) {
    res.status(result.status).json(result);
    return;
  }
  res.json(result);
});

app.get('/api/media/upload/status/:uploadId', (req, res) => {
  const session = mediaStore.getUploadStatus(String(req.params.uploadId || ''));
  if (!session) {
    res.status(404).json({ ok: false, error: 'Upload session not found.' });
    return;
  }
  res.json({ ok: true, session });
});

app.post(
  '/api/media/upload/chunk',
  express.raw({ type: 'application/octet-stream', limit: MAX_CHUNK_BYTES + 1024 }),
  (req, res) => {
    const uploadId = String(req.headers['x-upload-id'] || req.query.uploadId || '').trim();
    const chunkIndex = Number(req.headers['x-chunk-index'] ?? req.query.chunkIndex);
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const result = mediaStore.writeChunk(uploadId, chunkIndex, buf);
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    res.json(result);
  }
);

app.post('/api/media/upload/complete', async (req, res) => {
  const body = req.body || {};
  const uploadId = String(body.uploadId || '').trim();
  const assembled = mediaStore.assembleUpload(uploadId);
  if (!assembled.ok) {
    res.status(assembled.status).json(assembled);
    return;
  }

  let castResult: Record<string, unknown> | undefined;
  if (body.castNow) {
    const snap = tv.snapshot();
    const origin = `${req.protocol}://${req.get('host')}`;
    const plan = buildMediaCastPlan(snap.brand, origin, assembled.item.filename);
    const tvApply = tv.applyAction(plan.actionPayload);
    const bridgeRes = tvApply.ok
      ? await bridge.dispatchAction(snap.host, snap.brand, plan.actionPayload)
      : undefined;
    castResult = { plan, tv_action: tvApply, bridge: bridgeRes };
  }

  res.json({
    ok: true,
    item: assembled.item,
    cast: castResult,
    items: mediaStore.listMedia(),
  });
});

app.post('/api/media/cast', async (req, res) => {
  const body = req.body || {};
  const filename = sanitizeFilename(String(body.filename || ''));
  const resolved = mediaStore.resolveMediaFile(filename);
  if (!resolved) {
    res.status(404).json({ ok: false, error: 'Media file not found on server.' });
    return;
  }
  const snap = tv.snapshot();
  const origin = `${req.protocol}://${req.get('host')}`;
  const plan = buildMediaCastPlan(snap.brand, origin, resolved.safeName);
  const tvApply = tv.applyAction(plan.actionPayload);
  const bridgeRes = tvApply.ok
    ? await bridge.dispatchAction(snap.host, snap.brand, plan.actionPayload)
    : undefined;
  res.json({
    ok: true,
    filename: resolved.safeName,
    kind: resolved.kind,
    mime: resolved.mime,
    plan,
    tv_action: tvApply,
    bridge: bridgeRes,
  });
});

app.delete('/api/media/:filename', (req, res) => {
  const deleted = mediaStore.deleteMedia(String(req.params.filename || ''));
  if (!deleted) {
    res.status(404).json({ ok: false, error: 'Media file not found.' });
    return;
  }
  res.json({ ok: true, items: mediaStore.listMedia() });
});

app.get('/media_view/:filename', (req, res) => {
  const resolved = mediaStore.resolveMediaFile(String(req.params.filename || ''));
  if (!resolved) {
    res.status(404).send('Media file not found');
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
  );
  res.send(renderResilientMediaViewerHtml(resolved.safeName, resolved.kind, resolved.mime));
});

function handleMediaRawStream(req: express.Request, res: express.Response, headOnly: boolean): void {
  const resolved = mediaStore.resolveMediaFile(String(req.params.filename || ''));
  if (!resolved) {
    res.status(404).send('File not found');
    return;
  }

  const parsedRange = parseByteRange(req.headers.range, resolved.size, { kind: resolved.kind });
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', resolved.mime);
  res.setHeader('Cache-Control', 'public, max-age=3600, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Keep-Alive', 'timeout=60, max=1000');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (parsedRange.status === 416) {
    if (parsedRange.contentRange) {
      res.setHeader('Content-Range', parsedRange.contentRange);
    }
    res.status(416).end();
    return;
  }

  if (parsedRange.status === 206 && parsedRange.contentRange) {
    res.setHeader('Content-Range', parsedRange.contentRange);
    res.setHeader('Content-Length', String(parsedRange.chunkSize));
    res.status(206);
  } else {
    res.setHeader('Content-Length', String(resolved.size));
    res.status(200);
  }

  if (headOnly || resolved.size === 0) {
    res.end();
    return;
  }

  const stream = fs.createReadStream(resolved.path, {
    start: parsedRange.start,
    end: parsedRange.end,
    highWaterMark: 64 * 1024,
  });

  const cleanup = () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  stream.on('error', () => {
    cleanup();
    if (!res.headersSent) {
      res.status(500).end();
    } else {
      res.end();
    }
  });
  stream.pipe(res);
}

app.head('/media_raw/:filename', (req, res) => handleMediaRawStream(req, res, true));
app.get('/media_raw/:filename', (req, res) => handleMediaRawStream(req, res, false));

// ============================================================================
// SCREEN MIRRORING (MEDIAPROJECTION / WEB CAPTURE -> TOKENIZED MJPEG TO TV)
// ============================================================================
app.get('/api/mirror/status', (_req, res) => {
  const session = mirrorManager.getSnapshot();
  res.json({
    ok: true,
    active: Boolean(session),
    session,
  });
});

app.post('/api/mirror/start', async (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const tvIp = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const proto = req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0].trim() : req.protocol;
  const hostHdr = String(req.headers.host || `localhost:${PORT}`).trim();
  const origin = `${proto}://${hostHdr}`;

  const started = mirrorManager.startSession({
    brand,
    tvIp,
    quality: typeof body.quality === 'string' ? body.quality : '720p',
    fps: Number(body.fps ?? 15),
    origin,
  });

  if (!started.ok) {
    res.status(400).json({ ok: false, error: started.error });
    return;
  }

  // Open the mirror receiver page on the connected Smart TV
  const openCmd = { type: 'open_url' as const, url: started.session.viewerUrl };
  tv.applyAction({ action: 'open_url', url: started.session.viewerUrl });
  const tvDispatch = await bridge.dispatchStandardCommand(tvIp, brand, openCmd);

  res.json({
    ok: true,
    session: started.session,
    token: started.token,
    tv_dispatch: tvDispatch,
  });
});

app.post(
  '/api/mirror/frame',
  express.raw({ type: ['image/jpeg', 'application/octet-stream'], limit: MAX_MIRROR_FRAME_BYTES }),
  (req, res) => {
    const sessionId = String(req.headers['x-mirror-session'] || req.query.sessionId || '').trim();
    const token = String(req.headers['x-mirror-token'] || req.query.token || '').trim();
    const payload = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

    const result = mirrorManager.ingestFrame(sessionId, token, payload);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  }
);

app.post('/api/mirror/stop', (_req, res) => {
  const stopped = mirrorManager.stopSession();
  res.json({ ok: true, active: false, stopped });
});

app.get('/api/mirror/snapshot/:sessionId', (req, res) => {
  const sessionId = String(req.params.sessionId || '').trim();
  const token = String(req.query.token || '').trim();
  if (!mirrorManager.verifyAccess(sessionId, token)) {
    res.status(403).json({ ok: false, error: 'Invalid or inactive mirror token.' });
    return;
  }
  const frame = mirrorManager.getLatestFrame(sessionId, token);
  if (!frame) {
    res.status(204).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(frame);
});

app.get('/api/mirror/stream/:sessionId', (req, res) => {
  const sessionId = String(req.params.sessionId || '').trim();
  const token = String(req.query.token || '').trim();

  const writeFrame = (frame: Buffer) => {
    if (res.writableEnded) return;
    res.write(
      `--${MIRROR_MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`
    );
    res.write(frame);
    res.write('\r\n');
  };

  const sub = mirrorManager.subscribeStream(sessionId, token, (frame) => {
    if (!frame) {
      if (!res.writableEnded) res.end();
      return;
    }
    writeFrame(frame);
  });

  if (!sub.ok) {
    res.status(sub.status).json({ ok: false, error: sub.error });
    return;
  }

  res.setHeader('Content-Type', `multipart/x-mixed-replace; boundary=${MIRROR_MJPEG_BOUNDARY}`);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Connection', 'close');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.flushHeaders?.();

  if (sub.initialFrame) {
    writeFrame(sub.initialFrame);
  }

  const cleanup = () => sub.unsubscribe();
  req.on('close', cleanup);
  res.on('close', cleanup);
});

app.get('/mirror/view/:sessionId', (req, res) => {
  const sessionId = String(req.params.sessionId || '').trim();
  const token = String(req.query.token || '').trim();
  if (!mirrorManager.verifyAccess(sessionId, token)) {
    res.status(403).type('text/plain').send('Mirror session expired or invalid token.');
    return;
  }
  const snap = tv.snapshot();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(renderMirrorReceiverHtml(sessionId, token, `${snap.brand_label} ${snap.model}`));
});

// ============================================================================
// CONNECTION RESILIENCE: NETWORK DIAGNOSTICS, AUTO-IP HEAL, SMART WAKE & IR
// ============================================================================
function resolveKnownMac(ip: string, explicitMac?: string): string {
  const cleanExplicit = normalizeMacAddress(explicitMac || '');
  if (cleanExplicit) {
    if (isValidIpv4(ip)) savedMacByIp.set(ip, cleanExplicit);
    return cleanExplicit;
  }
  const fromMap = savedMacByIp.get(ip);
  if (fromMap) return fromMap;
  const fromMdns = mdnsDiscovery.getCachedDevices().find((d) => d.ip === ip && d.mac);
  if (fromMdns?.mac) {
    const norm = normalizeMacAddress(fromMdns.mac);
    if (norm) {
      savedMacByIp.set(ip, norm);
      return norm;
    }
  }
  const fromTv = tv.listTvs().tvs.find((t) => t.ip === ip && t.mac);
  if (fromTv?.mac) {
    const norm = normalizeMacAddress(fromTv.mac);
    if (norm) {
      savedMacByIp.set(ip, norm);
      return norm;
    }
  }
  return '';
}

async function handleNetworkDiagnostics(req: express.Request, res: express.Response): Promise<void> {
  const body = (req.method === 'POST' ? req.body : req.query) || {};
  const snap = tv.snapshot();
  const activeTvEntry = tv.listTvs().tvs.find((t) => t.active);
  const tvIp = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const mac = resolveKnownMac(tvIp, typeof body.mac === 'string' ? body.mac : undefined);

  const hb = await bridge.runHeartbeat(tv.listTvs().tvs, {
    timeoutMs: 350,
    ips: isValidIpv4(tvIp) ? [tvIp] : undefined,
    manual: true,
  });
  const activeProbe = hb.results.find((r) => r.ip === tvIp);
  const discovered = mdnsDiscovery.getCachedDevices();
  const combinedDiscovered = [
    ...discovered.map((d) => ({
      ip: d.ip,
      brand: d.brand,
      name: d.name,
      model: d.model,
      mac: d.mac,
    })),
    ...tv
      .listTvs()
      .tvs.filter((t) => !discovered.some((d) => d.ip === t.ip))
      .map((t) => ({
        ip: t.ip,
        brand: t.brand,
        name: t.name,
        model: t.model,
        mac: t.mac || savedMacByIp.get(t.ip),
      })),
  ];

  const report = diagnoseTvConnection({
    tvIp,
    brand,
    mac,
    localIps: getLocalLanIpv4Addresses(),
    tcpPortOpen: activeProbe ? activeProbe.online : Boolean(snap.connected),
    latencyMs: activeProbe ? activeProbe.rttMs : snap.connected ? 12 : null,
    discovered: combinedDiscovered,
    savedName: activeTvEntry?.name || snap.model,
  });

  res.json({ ok: true, report });
}

app.get('/api/diagnostics/network', (req, res) => {
  void handleNetworkDiagnostics(req, res);
});
app.post('/api/diagnostics/network', (req, res) => {
  void handleNetworkDiagnostics(req, res);
});

app.post('/api/tv/heal-ip', async (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const activeTvEntry = tv.listTvs().tvs.find((t) => t.active);
  const expectedIp = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const savedName =
    typeof body.name === 'string' && body.name.trim()
      ? body.name.trim()
      : activeTvEntry?.name || snap.model;
  const mac = resolveKnownMac(expectedIp, typeof body.mac === 'string' ? body.mac : undefined);

  const scan = await scanLocalNetworkTvs({
    timeoutMs: 700,
    cachedMdnsDevices: mdnsDiscovery.getCachedDevices(),
  });
  const candidates = [
    ...scan.devices.map((d) => ({
      ip: d.ip,
      brand: d.brand,
      name: d.name,
      model: d.model,
      mac: d.mac,
    })),
    ...tv
      .listTvs()
      .tvs.filter((t) => !scan.devices.some((d) => d.ip === t.ip))
      .map((t) => ({
        ip: t.ip,
        brand: t.brand,
        name: t.name,
        model: t.model,
        mac: t.mac || savedMacByIp.get(t.ip),
      })),
  ];

  const healed = resolveHealedIp({ ip: expectedIp, brand, name: savedName, mac }, candidates);
  if (healed.healed && isValidIpv4(healed.newIp)) {
    if (healed.mac) savedMacByIp.set(healed.newIp, healed.mac);
    tv.discover(healed.newIp, false, brand);
  }

  res.json({
    ok: true,
    ...healed,
    state: tv.snapshot(),
  });
});

app.post('/api/tv/smart-wake', async (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const tvIp = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const mac = resolveKnownMac(tvIp, typeof body.mac === 'string' ? body.mac : undefined);

  const wolResult = mac
    ? await sendSmartWakePackets(mac, tvIp)
    : { ok: false, targetsSent: [] as string[], ports: [9, 7], error: 'No MAC saved for this TV.' };

  tv.applyAction({ action: 'power_on' });
  const brandDispatch = await bridge.dispatchStandardCommand(tvIp, brand, {
    type: 'power',
    state: 'on',
  });

  res.json({
    ok: wolResult.ok || brandDispatch.ok,
    mac,
    targetsSent: wolResult.targetsSent,
    ports: wolResult.ports,
    wolError: wolResult.error || null,
    brandWake: brandDispatch,
    message: wolResult.ok
      ? `Smart Wake sent to ${mac} across ${wolResult.targetsSent.length} broadcast target(s) + ${brand.toUpperCase()} wake signal.`
      : `Sent ${brand.toUpperCase()} network wake signal (save TV MAC address for deep-sleep Wake-on-LAN).`,
    state: tv.snapshot(),
  });
});

app.get('/api/ir/profiles', (_req, res) => {
  res.json({
    ok: true,
    profiles: listIrBrandSummaries(),
  });
});

app.post('/api/ir/encode', (req, res) => {
  const body = req.body || {};
  const brand = typeof body.brand === 'string' ? body.brand : 'lg';
  const command = typeof body.command === 'string' ? body.command : '';
  const signal = buildIrSignal(brand, command);
  if (!signal) {
    res.status(400).json({ ok: false, error: 'Unsupported IR brand or command.' });
    return;
  }
  res.json({ ok: true, signal });
});

// ============================================================================
// ANDROID TV REMOTE v2 (PORTS 6467/6466 — NO ADB NEEDED)
// ============================================================================
app.get('/api/android-v2/status', (req, res) => {
  const snap = tv.snapshot();
  const ip = typeof req.query.ip === 'string' && req.query.ip.trim() ? req.query.ip.trim() : snap.host;
  res.json({ ok: true, session: androidV2Manager.getStatus(ip) });
});

app.post('/api/android-v2/pair/start', async (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const ip = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const deviceName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : `${snap.brand_label} ${snap.model}`;
  const result = await androidV2Manager.beginPairing(ip, deviceName);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

app.post('/api/android-v2/pair/verify', (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const ip = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const pin = typeof body.pin === 'string' ? body.pin : '';
  const result = androidV2Manager.verifyPin(ip, pin);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  tv.setTvPaired(ip, true, snap.brand);
  res.json(result);
});

// ============================================================================
// UNIVERSAL DLNA / UPnP AVTRANSPORT MEDIA CASTING
// ============================================================================
app.post('/api/dlna/cast', async (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const tvIp = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'SSJ Click Cast';
  const mimeType = typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : 'video/mp4';
  const kind = body.kind === 'audio' || body.kind === 'image' ? body.kind : 'video';

  const result = await dispatchDlnaCast({
    tvIp,
    mediaUrl,
    title,
    mimeType,
    kind,
  });
  if (!result.request_valid) {
    res.status(400).json(result);
    return;
  }
  if (!result.ok) {
    res.status(502).json(result);
    return;
  }
  res.json(result);
});

app.post('/api/dlna/transport', (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const tvIp = typeof body.ip === 'string' && body.ip.trim() ? body.ip.trim() : snap.host;
  const action = body.action === 'Pause' || body.action === 'Stop' ? body.action : 'Play';
  const env = buildDlnaTransportActionEnvelope(tvIp, action);
  if (!env) {
    res.status(400).json({ ok: false, error: 'DLNA transport requires a private LAN TV IP.' });
    return;
  }
  res.json({ ok: true, action: env.action, endpointUrl: env.endpointUrl });
});

// ============================================================================
// DYNAMIC APPS, LIVE CHANNELS, BRAND PRO STUDIO & TV SNAPSHOTS
// ============================================================================
app.get('/api/tv/apps-channels', (_req, res) => {
  const snap = tv.snapshot();
  const caps = getTvFeatureCapabilities(snap.brand);
  res.json({
    ok: true,
    brand: snap.brand,
    brand_label: snap.brand_label,
    host: snap.host,
    capabilities: caps,
    apps: getDynamicAppsForBrand(snap.brand),
    channels: getLiveChannelsForBrand(snap.brand),
    brandPro: brandProController.getState(),
    androidV2: androidV2Manager.getStatus(snap.host),
  });
});

app.post('/api/tv/channel', async (req, res) => {
  const body = req.body || {};
  const rawNum = String(body.number || '').replace(/\D/g, '').slice(0, 4);
  if (!rawNum) {
    res.status(400).json({ ok: false, error: 'Valid numeric channel number is required.' });
    return;
  }
  const snap = tv.snapshot();
  const report = await dispatchChannelTuneSequence({
    channelNumber: rawNum,
    brandLabel: snap.brand_label,
    dispatchDigit: (digit) =>
      bridge.dispatchStandardCommand(snap.host, snap.brand, { type: 'key', key: digit }),
    onDigitAccepted: (digit) => {
      tv.applyAction({ action: 'key', key: digit });
    },
  });

  const statusCode = report.ok ? 200 : report.status === 'unsupported' ? 422 : 502;
  res.status(statusCode).json({
    ...report,
    state: tv.snapshot(),
  });
});

app.post('/api/brand-pro/update', (req, res) => {
  const body = req.body || {};
  const snap = tv.snapshot();
  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim() : snap.brand;
  const feature = typeof body.feature === 'string' ? body.feature.trim() : '';
  const payload = body.payload && typeof body.payload === 'object' ? (body.payload as Record<string, unknown>) : {};
  const result = brandProController.updateFeature(brand, feature, payload);
  if (!result.ok) {
    res.status(result.status).json(result);
    return;
  }
  res.json(result);
});

app.get('/api/tv/snapshot.svg', (_req, res) => {
  const snap = tv.snapshot();
  const caps = getTvFeatureCapabilities(snap.brand);
  if (!caps.tvScreenshot) {
    res.status(400).type('text/plain').send('TV snapshot preview is not supported for this TV brand.');
    return;
  }
  const svg = renderTvSnapshotSvg({
    brandLabel: snap.brand_label,
    model: snap.model,
    host: snap.host,
    activeApp: snap.app || 'Live TV',
    channel: snap.channel || 'Live TV',
    volume: snap.volume,
    muted: snap.muted,
    pictureMode: snap.picture_mode || 'Cinema',
  });
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(svg);
});

// ============================================================================
// MULTI-ROOM TV GROUP ACTIONS & PUSH-TO-TALK VOICE COMMANDS
// ============================================================================
app.post('/api/multi-room/action', async (req, res) => {
  const body = req.body || {};
  const groupAction = String(body.groupAction || '').trim();
  if (!['power_off_all', 'mute_all', 'wake_all'].includes(groupAction)) {
    res.status(400).json({ ok: false, error: 'Unsupported multi-room action.' });
    return;
  }

  const allTvs = tv.listTvs().tvs;
  const results: Array<{ ip: string; name: string; brand: string; ok: boolean }> = [];

  for (const device of allTvs) {
    if (groupAction === 'wake_all') {
      const mac = resolveKnownMac(device.ip, device.mac);
      if (mac) await sendSmartWakePackets(mac, device.ip);
      const disp = await bridge.dispatchStandardCommand(device.ip, device.brand, { type: 'power', state: 'on' });
      results.push({ ip: device.ip, name: device.name, brand: device.brand, ok: Boolean(mac || disp.ok) });
    } else if (groupAction === 'power_off_all') {
      const disp = await bridge.dispatchStandardCommand(device.ip, device.brand, { type: 'power', state: 'off' });
      results.push({ ip: device.ip, name: device.name, brand: device.brand, ok: disp.ok });
    } else {
      const disp = await bridge.dispatchStandardCommand(device.ip, device.brand, { type: 'mute', state: true });
      results.push({ ip: device.ip, name: device.name, brand: device.brand, ok: disp.ok });
    }
  }

  if (groupAction === 'power_off_all') tv.applyAction({ action: 'power_off' });
  if (groupAction === 'mute_all') tv.applyAction({ action: 'mute', value: true });
  if (groupAction === 'wake_all') tv.applyAction({ action: 'power_on' });

  res.json({
    ok: true,
    groupAction,
    count: results.length,
    results,
    message:
      groupAction === 'power_off_all'
        ? `Sent Power Off to ${results.length} registered TVs.`
        : groupAction === 'mute_all'
          ? `Muted all ${results.length} registered TVs.`
          : `Sent Smart Wake to ${results.length} registered TVs.`,
    state: tv.snapshot(),
  });
});

app.post('/api/voice/command', async (req, res) => {
  const body = req.body || {};
  const transcript = typeof body.transcript === 'string' ? body.transcript.slice(0, 200) : '';
  const intent = parseVoiceCommand(transcript);
  const snap = tv.snapshot();

  if (intent.type === 'action') {
    tv.applyAction(intent.action as Parameters<typeof tv.applyAction>[0]);
    const stdCmd = normalizeActionToTvCommand(intent.action as Parameters<typeof normalizeActionToTvCommand>[0]);
    if (stdCmd) {
      await bridge.dispatchStandardCommand(snap.host, snap.brand, stdCmd);
    }
    res.json({ ok: true, transcript, intent, summary: intent.summary, state: tv.snapshot() });
    return;
  }

  if (intent.type === 'brand_pro') {
    const upd = brandProController.updateFeature(snap.brand, intent.feature, intent.payload);
    if (!upd.ok) {
      res.json({ ok: false, transcript, intent, summary: upd.error, state: tv.snapshot() });
      return;
    }
    res.json({ ok: true, transcript, intent, summary: upd.message, brandPro: upd.state, state: tv.snapshot() });
    return;
  }

  if (intent.type === 'multi_room') {
    const allTvs = tv.listTvs().tvs;
    for (const device of allTvs) {
      if (intent.groupAction === 'power_off_all') {
        await bridge.dispatchStandardCommand(device.ip, device.brand, { type: 'power', state: 'off' });
      } else if (intent.groupAction === 'mute_all') {
        await bridge.dispatchStandardCommand(device.ip, device.brand, { type: 'mute', state: true });
      } else {
        const mac = resolveKnownMac(device.ip, device.mac);
        if (mac) await sendSmartWakePackets(mac, device.ip);
        await bridge.dispatchStandardCommand(device.ip, device.brand, { type: 'power', state: 'on' });
      }
    }
    if (intent.groupAction === 'power_off_all') tv.applyAction({ action: 'power_off' });
    if (intent.groupAction === 'mute_all') tv.applyAction({ action: 'mute', value: true });
    if (intent.groupAction === 'wake_all') tv.applyAction({ action: 'power_on' });
    res.json({ ok: true, transcript, intent, summary: `${intent.summary} (${allTvs.length} TVs)`, state: tv.snapshot() });
    return;
  }

  res.json({ ok: false, transcript, intent, summary: intent.summary, state: tv.snapshot() });
});

// ============================================================================
// SMART HOME / HOME ASSISTANT WEBHOOK PROXY
// ============================================================================
app.post('/api/webhooks/trigger', async (req, res) => {
  const body = req.body || {};
  const check = isValidWebhookUrl(typeof body.url === 'string' ? body.url : '');
  if (!check.ok) {
    res.status(400).json({ ok: false, error: check.reason || 'Invalid webhook URL.' });
    return;
  }

  const method = String(body.method || 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST';
  const name = typeof body.name === 'string' ? body.name.slice(0, 64) : 'Webhook';
  const rawPayload = typeof body.bodyJson === 'string' ? body.bodyJson.trim() : '';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const fetchOpts: RequestInit = {
      method,
      signal: controller.signal,
      redirect: 'manual',
    };
    if (method === 'POST') {
      fetchOpts.headers = { 'Content-Type': 'application/json' };
      fetchOpts.body = rawPayload || JSON.stringify({ source: 'ssj-click', name, ts: Date.now() });
    }
    const response = await fetch(check.normalized, fetchOpts);
    clearTimeout(timeout);
    res.json({
      ok: response.ok,
      status: response.status,
      name,
      message: response.ok
        ? `Triggered "${name}" (HTTP ${response.status}).`
        : `Webhook "${name}" returned HTTP ${response.status}.`,
    });
  } catch (err) {
    clearTimeout(timeout);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    res.status(502).json({
      ok: false,
      name,
      error: isAbort
        ? `Webhook "${name}" timed out after 4.5s.`
        : `Could not reach "${name}" from this server. Check your Home Assistant / LAN URL.`,
    });
  }
});

const bind = resolveBindHost();
const server = app.listen(PORT, bind.host, () => {
  console.log(
    `SSJ Click RemoteTV server listening on http://${bind.host}:${PORT} (${bind.reason}; auth=required, install-id=${tokenManager.getInstallTokenFingerprint()})`
  );
});
// Prevent Node.js from dropping long Smart TV video/music streams or slow Wi-Fi uploads
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 0;
