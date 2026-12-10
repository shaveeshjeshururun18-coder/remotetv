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

test('isSameOriginBootstrapRequest enforces bootstrap header and rejects cross-site origins', () => {
  assert.equal(
    isSameOriginBootstrapRequest({
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
    }).ok,
    false
  );

  assert.equal(
    isSameOriginBootstrapRequest({
      host: 'localhost:3000',
      origin: 'https://evil.example',
      secFetchSite: 'cross-site',
      bootstrapHeader: '1',
    }).ok,
    false
  );

  assert.equal(
    isSameOriginBootstrapRequest({
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      secFetchSite: 'same-origin',
      bootstrapHeader: '1',
    }).ok,
    true
  );

  assert.equal(
    isSameOriginBootstrapRequest({
      host: '192.168.1.10:3000',
      origin: ANDROID_APP_ASSETS_ORIGIN,
      secFetchSite: 'cross-site',
      bootstrapHeader: '1',
    }).ok,
    true
  );
});

test('SessionTokenManager issues, validates, expires, and revokes bearer tokens safely', () => {
  let nowMs = 1_000_000;
  const mgr = new SessionTokenManager({
    staticAccessToken: 'static-secret-token-1234',
    sessionTtlMs: 60_000,
    maxSessions: 4,
    now: () => nowMs,
  });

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
