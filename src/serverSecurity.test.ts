import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANDROID_APP_ASSETS_ORIGIN,
  SessionTokenManager,
  SlidingWindowRateLimiter,
  extractBearerToken,
  isSameOriginBootstrapRequest,
  redactSensitiveData,
  resolveAllowedOrigin,
  resolveBindHost,
  resolveTrustProxySetting,
  resolveTrustedClientIp,
} from './serverSecurity.ts';

test('resolveAllowedOrigin rejects arbitrary cross-origin sites and allows same-origin, localhost, Android WebViewAssetLoader, and configured origins', () => {
  assert.equal(
    resolveAllowedOrigin({ origin: 'https://evil.example', host: 'localhost:3000' }),
    null
  );
  assert.equal(
    resolveAllowedOrigin({ origin: 'http://attacker.local:8080', host: '192.168.1.10:3000' }),
    null
  );
  assert.equal(
    resolveAllowedOrigin({ origin: 'javascript:alert(1)', host: 'localhost:3000' }),
    null
  );

  assert.equal(
    resolveAllowedOrigin({ origin: 'http://localhost:3000', host: 'localhost:3000' }),
    'http://localhost:3000'
  );
  assert.equal(
    resolveAllowedOrigin({ origin: 'https://preview.example.dev', forwardedHost: 'preview.example.dev' }),
    'https://preview.example.dev'
  );
  assert.equal(
    resolveAllowedOrigin({ origin: ANDROID_APP_ASSETS_ORIGIN, host: '192.168.1.9:3000' }),
    ANDROID_APP_ASSETS_ORIGIN
  );
  assert.equal(
    resolveAllowedOrigin({
      origin: 'https://remote.home.lan',
      host: '127.0.0.1:3000',
      extraAllowedOrigins: ['https://remote.home.lan'],
    }),
    'https://remote.home.lan'
  );
});

test('isSameOriginBootstrapRequest strictly rejects missing Origin/Referer, missing nonce, and cross-site requests', () => {
  const validNonce = 'a'.repeat(43);

  // Missing BOTH Origin and Referer MUST be rejected even with X-RemoteTV-Bootstrap: 1 and a nonce
  const missingBoth = isSameOriginBootstrapRequest({
    host: 'localhost:3000',
    bootstrapHeader: '1',
    bootstrapNonce: validNonce,
  });
  assert.equal(missingBoth.ok, false);

  // Missing bootstrap header rejected
  assert.equal(
    isSameOriginBootstrapRequest({
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      bootstrapNonce: validNonce,
    }).ok,
    false
  );

  // Missing bootstrap nonce rejected
  assert.equal(
    isSameOriginBootstrapRequest({
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      secFetchSite: 'same-origin',
      bootstrapHeader: '1',
    }).ok,
    false
  );

  // Cross-site Origin rejected
  assert.equal(
    isSameOriginBootstrapRequest({
      host: 'localhost:3000',
      origin: 'https://evil.example',
      secFetchSite: 'cross-site',
      bootstrapHeader: '1',
      bootstrapNonce: validNonce,
    }).ok,
    false
  );

  // Cross-site Sec-Fetch-Site rejected even with allowed origin
  assert.equal(
    isSameOriginBootstrapRequest({
      host: '192.168.1.10:3000',
      origin: ANDROID_APP_ASSETS_ORIGIN,
      secFetchSite: 'cross-site',
      bootstrapHeader: '1',
      bootstrapNonce: validNonce,
    }).ok,
    false
  );

  // Valid same-origin Origin + nonce accepted
  const validByOrigin = isSameOriginBootstrapRequest({
    host: 'localhost:3000',
    origin: 'http://localhost:3000',
    secFetchSite: 'same-origin',
    bootstrapHeader: '1',
    bootstrapNonce: validNonce,
  });
  assert.equal(validByOrigin.ok, true);

  // Valid same-origin Referer + nonce accepted when Origin is omitted
  const validByReferer = isSameOriginBootstrapRequest({
    host: 'localhost:3000',
    referer: 'http://localhost:3000/',
    secFetchSite: 'same-origin',
    bootstrapHeader: '1',
    bootstrapNonce: validNonce,
  });
  assert.equal(validByReferer.ok, true);
});

test('SessionTokenManager issues, validates, expires, revokes bearer tokens and consumes single-use bootstrap nonces', () => {
  let nowMs = 1_000_000;
  const mgr = new SessionTokenManager({
    staticAccessToken: 'static-secret-token-1234',
    sessionTtlMs: 60_000,
    bootstrapNonceTtlMs: 30_000,
    maxSessions: 4,
    now: () => nowMs,
  });

  // Single-use bootstrap nonce lifecycle
  const n1 = mgr.issueBootstrapNonce();
  assert.ok(n1.nonce.length >= 32);
  assert.equal(mgr.consumeBootstrapNonce('forged-nonce-123456789012345678901234'), false);
  assert.equal(mgr.consumeBootstrapNonce(n1.nonce), true);
  // Replay MUST be rejected
  assert.equal(mgr.consumeBootstrapNonce(n1.nonce), false);

  // Expired bootstrap nonce MUST be rejected
  const n2 = mgr.issueBootstrapNonce();
  nowMs += 31_000;
  assert.equal(mgr.consumeBootstrapNonce(n2.nonce), false);

  assert.equal(mgr.verifyToken(''), false);
  assert.equal(mgr.verifyToken('wrong-token'), false);
  assert.equal(mgr.verifyToken('static-secret-token-1234'), true);

  const s1 = mgr.issueSession();
  assert.ok(s1.token.length >= 32);
  assert.equal(mgr.verifyToken(s1.token), true);
  assert.equal(extractBearerToken({ authorization: `Bearer ${s1.token}` }), s1.token);
  assert.equal(extractBearerToken({ 'x-remotetv-token': s1.token }), s1.token);

  // Advance past TTL -> token expires
  nowMs += 61_000;
  assert.equal(mgr.verifyToken(s1.token), false);

  const s2 = mgr.issueSession();
  assert.equal(mgr.verifyToken(s2.token), true);
  assert.equal(mgr.revokeSession(s2.token), true);
  assert.equal(mgr.verifyToken(s2.token), false);
});

test('resolveTrustProxySetting defaults to false for direct connections and honors explicit config or cloud runtime', () => {
  const direct = resolveTrustProxySetting({});
  assert.equal(direct.enabled, false);
  assert.equal(direct.value, false);

  const explicitOff = resolveTrustProxySetting({ K_SERVICE: 'svc', REMOTETV_TRUST_PROXY: 'false' });
  assert.equal(explicitOff.enabled, false);
  assert.equal(explicitOff.value, false);

  const explicitHops = resolveTrustProxySetting({ REMOTETV_TRUST_PROXY: '2' });
  assert.equal(explicitHops.enabled, true);
  assert.equal(explicitHops.value, 2);

  const explicitLoopback = resolveTrustProxySetting({ REMOTETV_TRUST_PROXY: 'loopback' });
  assert.equal(explicitLoopback.enabled, true);
  assert.equal(explicitLoopback.value, 'loopback');

  const cloud = resolveTrustProxySetting({ APP_URL: 'https://preview.example.dev' });
  assert.equal(cloud.enabled, true);
  assert.equal(cloud.value, 1);
});

test('resolveTrustedClientIp relies strictly on Express req.ip or socket remoteAddress (ignores arbitrary forwarded headers)', () => {
  assert.equal(
    resolveTrustedClientIp({ ip: '192.168.1.40', socket: { remoteAddress: '127.0.0.1' } }),
    '192.168.1.40'
  );
  assert.equal(
    resolveTrustedClientIp({ ip: '', socket: { remoteAddress: '127.0.0.1' } }),
    '127.0.0.1'
  );
  assert.equal(resolveTrustedClientIp({}), 'unknown');
});

test('SlidingWindowRateLimiter enforces per-IP limits and resets after window passes', () => {
  let nowMs = 10_000;
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 10_000,
    maxRequests: 3,
    now: () => nowMs,
  });

  assert.equal(limiter.check('10.0.0.1').allowed, true);
  assert.equal(limiter.check('10.0.0.1').allowed, true);
  assert.equal(limiter.check('10.0.0.1').allowed, true);
  const blocked = limiter.check('10.0.0.1');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Different IP is unaffected
  assert.equal(limiter.check('10.0.0.2').allowed, true);

  // Advance beyond window -> allowed again
  nowMs += 10_500;
  assert.equal(limiter.check('10.0.0.1').allowed, true);
});

test('redactSensitiveData masks pairing keys, PSKs, PINs, and auth tokens recursively', () => {
  const payload = {
    ip: '192.168.1.52',
    has_psk: true,
    psk: '4321',
    client_key: 'deadbeef1234',
    nested: {
      headers: {
        'X-Auth-PSK': '4321',
        'Content-Type': 'application/json',
      },
      token: 'secret-tok',
      pin: '9876',
    },
  };
  const clean = redactSensitiveData(payload);
  assert.equal(clean.ip, '192.168.1.52');
  assert.equal(clean.has_psk, true);
  assert.equal(clean.psk, '[REDACTED]');
  assert.equal(clean.client_key, '[REDACTED]');
  assert.equal(clean.nested.headers['X-Auth-PSK'], '[REDACTED]');
  assert.equal(clean.nested.headers['Content-Type'], 'application/json');
  assert.equal(clean.nested.token, '[REDACTED]');
  assert.equal(clean.nested.pin, '[REDACTED]');
});

test('resolveBindHost defaults to loopback 127.0.0.1 unless LAN or container env is enabled', () => {
  const local = resolveBindHost({}, false);
  assert.equal(local.host, '127.0.0.1');
  assert.equal(local.lanExposed, false);

  const lan = resolveBindHost({ REMOTETV_ALLOW_LAN: '1' }, false);
  assert.equal(lan.host, '0.0.0.0');
  assert.equal(lan.lanExposed, true);

  const explicit = resolveBindHost({ HOST: '192.168.1.9' }, false);
  assert.equal(explicit.host, '192.168.1.9');

  const container = resolveBindHost({}, true);
  assert.equal(container.host, '0.0.0.0');
  assert.equal(container.lanExposed, true);
});
