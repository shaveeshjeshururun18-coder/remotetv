import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchDlnaCast } from './dlnaMediaCast.ts';

test('dispatchDlnaCast rejects public IPs or invalid media URLs with request_valid=false', async () => {
  const res = await dispatchDlnaCast({
    tvIp: '8.8.8.8',
    mediaUrl: 'http://192.168.1.9:3000/video.mp4',
    title: 'Sample',
    mimeType: 'video/mp4',
    kind: 'video',
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'invalid_request');
  assert.equal(res.request_valid, false);
  assert.equal(res.uri_accepted, false);
  assert.equal(res.playback_command_accepted, false);
  assert.equal(res.deliveredOverLan, false);
});

test('dispatchDlnaCast returns ok=true only when both SetAVTransportURI and Play succeed', async () => {
  const calls: string[] = [];
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const hdrs = (init?.headers || {}) as Record<string, string>;
    calls.push(hdrs.SOAPACTION || '');
    return new Response('<ok/>', { status: 200 });
  }) as typeof fetch;

  const res = await dispatchDlnaCast(
    {
      tvIp: '192.168.1.42',
      mediaUrl: 'http://192.168.1.9:3000/api/media/stream/demo',
      title: 'Demo Movie',
      mimeType: 'video/mp4',
      kind: 'video',
    },
    mockFetch
  );

  assert.equal(calls.length, 2);
  assert.match(calls[0], /SetAVTransportURI/);
  assert.match(calls[1], /Play/);
  assert.equal(res.ok, true);
  assert.equal(res.status, 'delivered');
  assert.equal(res.request_valid, true);
  assert.equal(res.uri_accepted, true);
  assert.equal(res.playback_command_accepted, true);
  assert.equal(res.deliveredOverLan, true);
  assert.equal(res.uri_status_code, 200);
  assert.equal(res.playback_status_code, 200);
});

test('dispatchDlnaCast reports partial_failure and ok=false when SetAVTransportURI succeeds but Play returns 500', async () => {
  let step = 0;
  const mockFetch = (async () => {
    step += 1;
    if (step === 1) return new Response('<ok/>', { status: 200 });
    return new Response('<UPnPError><errorCode>701</errorCode></UPnPError>', { status: 500 });
  }) as typeof fetch;

  const res = await dispatchDlnaCast(
    {
      tvIp: '192.168.1.42',
      mediaUrl: 'http://192.168.1.9:3000/api/media/stream/demo',
      title: 'Demo Movie',
      mimeType: 'video/mp4',
      kind: 'video',
    },
    mockFetch
  );

  assert.equal(res.ok, false);
  assert.equal(res.status, 'partial_failure');
  assert.equal(res.request_valid, true);
  assert.equal(res.uri_accepted, true);
  assert.equal(res.playback_command_accepted, false);
  assert.equal(res.uri_status_code, 200);
  assert.equal(res.playback_status_code, 500);
  assert.equal(res.deliveredOverLan, false);
  assert.match(res.error || '', /HTTP 500/);
});

test('dispatchDlnaCast reports ok=false and failed/timed_out on LAN network error instead of falsely claiming ok=true', async () => {
  const failingFetch = (async () => {
    throw new Error('ECONNREFUSED');
  }) as typeof fetch;

  const res = await dispatchDlnaCast(
    {
      tvIp: '192.168.1.42',
      mediaUrl: 'http://192.168.1.9:3000/api/media/stream/demo',
      title: 'Offline TV',
      mimeType: 'video/mp4',
      kind: 'video',
    },
    failingFetch
  );

  assert.equal(res.ok, false);
  assert.equal(res.status, 'failed');
  assert.equal(res.request_valid, true);
  assert.equal(res.uri_accepted, false);
  assert.equal(res.playback_command_accepted, false);
  assert.equal(res.deliveredOverLan, false);
  assert.match(res.error || '', /ECONNREFUSED/);
});
