import crypto from 'node:crypto';
import fs from 'node:fs';

export const ANDROID_APP_ASSETS_ORIGIN = 'https://appassets.androidplatform.net';

export interface CorsCheckInput {
  origin?: string | null;
  host?: string | null;
  forwardedHost?: string | null;
  extraAllowedOrigins?: string[];
}

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return null;
  }
}

export function parseAllowedOriginsEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const list: string[] = [];
  const raw = [env.REMOTETV_ALLOWED_ORIGINS || '', env.APP_URL || ''].join(',');
  for (const part of raw.split(',')) {
    const norm = normalizeOrigin(part);
    if (norm && !list.includes(norm)) {
      list.push(norm);
    }
  }
  return list;
}

/**
 * Strictly validates an HTTP Origin header against same-origin host, local loopback,
 * Android WebViewAssetLoader origin, and explicitly configured origins.
 * Never returns '*' for API routes.
 */
export function resolveAllowedOrigin(input: CorsCheckInput): string | null {
  const rawOrigin = String(input.origin || '').trim();
  if (!rawOrigin) return null;

  const normalized = normalizeOrigin(rawOrigin);
  if (!normalized) return null;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  // Allow fixed HTTPS-style Android WebViewAssetLoader origin
  if (normalized === ANDROID_APP_ASSETS_ORIGIN) {
    return rawOrigin;
  }

  // Allow exact same host (including reverse-proxied X-Forwarded-Host)
  const candidateHosts = [input.forwardedHost, input.host]
    .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
    .flatMap((h) => h.split(',').map((s) => s.trim().toLowerCase()))
    .filter(Boolean);

  if (candidateHosts.includes(parsed.host.toLowerCase())) {
    return rawOrigin;
  }

  // Allow local loopback dev/desktop origins
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
    return rawOrigin;
  }

  // Allow explicitly configured origins (REMOTETV_ALLOWED_ORIGINS / APP_URL)
  const extras = (input.extraAllowedOrigins || [])
    .map((o) => normalizeOrigin(o))
    .filter((o): o is string => Boolean(o));
  if (extras.includes(normalized)) {
    return rawOrigin;
  }

  return null;
}

export interface BootstrapGuardHeaders {
  origin?: string;
  referer?: string;
  host?: string;
  forwardedHost?: string;
  secFetchSite?: string;
  bootstrapHeader?: string;
}

/**
 * Guards the same-origin session bootstrap endpoint (/api/auth/session).
 * Requires an explicit non-simple header (preventing basic cross-site CSRF) and
 * rejects cross-site Sec-Fetch-Site or disallowed Origin/Referer headers.
 */
export function isSameOriginBootstrapRequest(
  headers: BootstrapGuardHeaders,
  extraAllowedOrigins: string[] = []
): { ok: true } | { ok: false; reason: string } {
  if (String(headers.bootstrapHeader || '').trim() !== '1') {
    return { ok: false, reason: 'Missing X-RemoteTV-Bootstrap header.' };
  }

  const fetchSite = String(headers.secFetchSite || '').trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    // Allow Android WebViewAssetLoader origin explicitly even if WebView marks it cross-site
    const originAllowed =
      headers.origin && normalizeOrigin(headers.origin) === ANDROID_APP_ASSETS_ORIGIN;
    if (!originAllowed) {
      return { ok: false, reason: `Cross-site session bootstrap rejected (${fetchSite}).` };
    }
  }

  if (headers.origin) {
    const allowed = resolveAllowedOrigin({
      origin: headers.origin,
      host: headers.host,
      forwardedHost: headers.forwardedHost,
      extraAllowedOrigins,
    });
    if (!allowed) {
      return { ok: false, reason: 'Disallowed origin for session bootstrap.' };
    }
  } else if (headers.referer) {
    let refOrigin: string | null = null;
    try {
      const u = new URL(headers.referer);
      refOrigin = `${u.protocol}//${u.host}`;
    } catch {
      return { ok: false, reason: 'Malformed Referer header.' };
    }
    const allowed = resolveAllowedOrigin({
      origin: refOrigin,
      host: headers.host,
      forwardedHost: headers.forwardedHost,
      extraAllowedOrigins,
    });
    if (!allowed) {
      return { ok: false, reason: 'Disallowed referer origin for session bootstrap.' };
    }
  }

  return { ok: true };
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface IssuedSessionToken {
  token: string;
  expiresAt: number;
  issuedAt: number;
}

export interface SessionTokenManagerOptions {
  staticAccessToken?: string;
  sessionTtlMs?: number;
  maxSessions?: number;
  now?: () => number;
}

export class SessionTokenManager {
  private readonly staticToken: string | null;
  private readonly installToken: string;
  private readonly sessionTtlMs: number;
  private readonly maxSessions: number;
  private readonly now: () => number;
  private readonly sessions = new Map<string, { issuedAt: number; expiresAt: number }>();

  constructor(options: SessionTokenManagerOptions = {}) {
    const configured = String(options.staticAccessToken ?? process.env.REMOTETV_ACCESS_TOKEN ?? '').trim();
    this.staticToken = configured.length >= 8 ? configured : null;
    this.installToken = crypto.randomBytes(32).toString('base64url');
    this.sessionTtlMs = Math.max(60_000, Number(options.sessionTtlMs ?? 4 * 60 * 60 * 1000));
    this.maxSessions = Math.max(4, Number(options.maxSessions ?? 64));
    this.now = options.now ?? (() => Date.now());
  }

  public hasStaticToken(): boolean {
    return this.staticToken !== null;
  }

  public getInstallTokenFingerprint(): string {
    return crypto.createHash('sha256').update(this.installToken).digest('hex').slice(0, 12);
  }

  public pruneExpired(): number {
    const current = this.now();
    let removed = 0;
    for (const [token, meta] of this.sessions.entries()) {
      if (meta.expiresAt <= current) {
        this.sessions.delete(token);
        removed++;
      }
    }
    return removed;
  }

  public issueSession(): IssuedSessionToken {
    this.pruneExpired();
    if (this.sessions.size >= this.maxSessions) {
      // Evict oldest session
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, v] of this.sessions.entries()) {
        if (v.issuedAt < oldestTime) {
          oldestTime = v.issuedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) this.sessions.delete(oldestKey);
    }

    const issuedAt = this.now();
    const expiresAt = issuedAt + this.sessionTtlMs;
    const token = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(token, { issuedAt, expiresAt });
    return { token, issuedAt, expiresAt };
  }

  public revokeSession(token: string): boolean {
    return this.sessions.delete(token);
  }

  public verifyToken(candidate: string | null | undefined): boolean {
    const raw = String(candidate || '').trim();
    if (!raw || raw.length < 8) return false;

    if (this.staticToken && timingSafeCompare(raw, this.staticToken)) {
      return true;
    }

    if (timingSafeCompare(raw, this.installToken)) {
      return true;
    }

    this.pruneExpired();
    const current = this.now();
    for (const [stored, meta] of this.sessions.entries()) {
      if (meta.expiresAt > current && timingSafeCompare(raw, stored)) {
        return true;
      }
    }
    return false;
  }

  public activeSessionCount(): number {
    this.pruneExpired();
    return this.sessions.size;
  }
}

export function extractBearerToken(headers: {
  authorization?: string;
  'x-remotetv-token'?: string;
}): string | null {
  const auth = String(headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  const alt = String(headers['x-remotetv-token'] || '').trim();
  return alt || null;
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: { windowMs: number; maxRequests: number; now?: () => number }) {
    this.windowMs = Math.max(1000, options.windowMs);
    this.maxRequests = Math.max(1, options.maxRequests);
    this.now = options.now ?? (() => Date.now());
  }

  public check(key: string): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const bucket = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);

    if (bucket.length >= this.maxRequests) {
      const oldest = bucket[0] ?? current;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - current) / 1000));
      this.buckets.set(key, bucket);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    bucket.push(current);
    this.buckets.set(key, bucket);

    // Opportunistic map size cap to prevent unbounded memory growth
    if (this.buckets.size > 2000) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - bucket.length),
      retryAfterSec: 0,
    };
  }
}

const SENSITIVE_KEY_RE =
  /^(client[_-]?key|psk|pin|token|auth[_-]?token|access[_-]?token|password|secret|x-auth-psk|authorization)$/i;

/**
 * Recursively masks sensitive credential fields (client keys, PSKs, PINs, auth tokens)
 * so raw secrets are never exposed in logs or API responses.
 */
export function redactSensitiveData<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k) && typeof v === 'string' && v.trim().length > 0) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      out[k] = redactSensitiveData(v);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

/**
 * Resolves the server bind address:
 * - Defaults to loopback 127.0.0.1 for safe desktop/local runs.
 * - Uses 0.0.0.0 only when LAN mode is explicitly enabled (REMOTETV_ALLOW_LAN=1),
 *   HOST is explicitly provided, or the app runs inside a managed cloud/container preview.
 */
export function resolveBindHost(
  env: NodeJS.ProcessEnv = process.env,
  isContainerOverride?: boolean
): { host: string; lanExposed: boolean; reason: string } {
  const explicitHost = String(env.HOST || '').trim();
  if (explicitHost) {
    return {
      host: explicitHost,
      lanExposed: explicitHost === '0.0.0.0' || explicitHost === '::',
      reason: 'HOST environment variable',
    };
  }

  const allowLan = String(env.REMOTETV_ALLOW_LAN || '').trim().toLowerCase();
  if (allowLan === '1' || allowLan === 'true' || allowLan === 'yes') {
    return {
      host: '0.0.0.0',
      lanExposed: true,
      reason: 'REMOTETV_ALLOW_LAN enabled',
    };
  }

  const inCloudContainer =
    isContainerOverride !== undefined
      ? isContainerOverride
      : Boolean(
          env.K_SERVICE ||
            env.APP_URL ||
            env.GOOGLE_CLOUD_PROJECT ||
            env.CLOUD_RUN_JOB ||
            env.CODESPACES ||
            fs.existsSync('/.dockerenv')
        );

  if (inCloudContainer) {
    return {
      host: '0.0.0.0',
      lanExposed: true,
      reason: 'container/preview proxy environment',
    };
  }

  return {
    host: '127.0.0.1',
    lanExposed: false,
    reason: 'loopback-only default (set REMOTETV_ALLOW_LAN=1 for LAN access)',
  };
}
