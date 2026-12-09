import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MIRROR_FRAME_BYTES,
  MAX_MIRROR_VIEWERS,
  ScreenMirrorManager,
  isValidJpegFrame,
  renderMirrorReceiverHtml,
  resolveMirrorPreset,
} from './screenMirror.ts';

function makeValidJpeg(extraBytes = 16): Buffer {
  const buf = Buffer.alloc(4 + extraBytes);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf;
}

test('resolveMirrorPreset clamps resolution presets and FPS safely', () => {
  assert.deepEqual(resolveMirrorPreset('480p', 10), {
    quality: '480p',
    maxWidth: 854,
    maxHeight: 480,
    fps: 10,
    jpegQuality: 0.62,
  });
  assert.equal(resolveMirrorPreset('720p', 99).fps, 30);
  assert.equal(resolveMirrorPreset('1080p', 1).fps, 5);
  assert.equal(resolveMirrorPreset('unknown', 15).quality, '720p');
});

test('ScreenMirrorManager gates session creation by TV mediaCast capability', () => {
  const mgr = new ScreenMirrorManager();
  const blocked = mgr.startSession({ brand: 'sony', tvIp: '192.168.1.52' });
  assert.equal(blocked.ok, false);

  const started = mgr.startSession({
    brand: 'lg',
    tvIp: '192.168.1.2',
    quality: '720p',
    fps: 15,
    origin: 'http://192.168.1.10:3000',
  });
  assert.equal(started.ok, true);
  if (started.ok) {
    assert.ok(started.token.length === 32);
    assert.ok(started.session.viewerUrl.includes('/mirror/view/'));
    assert.ok(started.session.streamUrl.includes('/api/mirror/stream/'));
  }
});

test('ScreenMirrorManager enforces token auth, JPEG validation, viewer cap, and clean stop', () => {
  const mgr = new ScreenMirrorManager();
  const started = mgr.startSession({ brand: 'samsung', tvIp: '192.168.1.31' });
  assert.equal(started.ok, true);
  if (!started.ok) return;

  const { sessionId } = started.session;
  const { token } = started;

  // Reject wrong token
  const badAuth = mgr.ingestFrame(sessionId, '00000000000000000000000000000000', makeValidJpeg());
  assert.equal(badAuth.ok, false);

  // Reject non-JPEG payload and oversized frames
  assert.equal(isValidJpegFrame(Buffer.from('not-a-jpeg')), false);
  assert.equal(isValidJpegFrame(Buffer.alloc(MAX_MIRROR_FRAME_BYTES + 1)), false);
  const badImg = mgr.ingestFrame(sessionId, token, Buffer.from('PNG_DATA'));
  assert.equal(badImg.ok, false);

  // Subscribe viewers up to MAX_MIRROR_VIEWERS and verify fan-out
  const received: number[] = [];
  const unsubs: Array<() => void> = [];
  for (let i = 0; i < MAX_MIRROR_VIEWERS; i++) {
    const sub = mgr.subscribeStream(sessionId, token, (frame) => {
      if (frame) received.push(frame.length);
    });
    assert.equal(sub.ok, true);
    if (sub.ok) unsubs.push(sub.unsubscribe);
  }
  const overflow = mgr.subscribeStream(sessionId, token, () => {});
  assert.equal(overflow.ok, false);

  const okFrame = mgr.ingestFrame(sessionId, token, makeValidJpeg(32));
  assert.equal(okFrame.ok, true);
  assert.equal(received.length, MAX_MIRROR_VIEWERS);
  assert.equal(mgr.getSnapshot()?.frameCount, 1);

  // Stopping clears session, disconnects viewers, and rejects subsequent tokens
  assert.equal(mgr.stopSession(), true);
  assert.equal(mgr.getSnapshot(), null);
  assert.equal(mgr.verifyAccess(sessionId, token), false);
  unsubs.forEach((fn) => fn());
});

test('renderMirrorReceiverHtml escapes TV label and includes tokenized stream path', () => {
  const html = renderMirrorReceiverHtml(
    '0123456789abcdef',
    'abcdef0123456789abcdef0123456789',
    'LG <script>alert(1)</script>'
  );
  assert.ok(html.includes('/api/mirror/stream/0123456789abcdef?token=abcdef0123456789abcdef0123456789'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});
