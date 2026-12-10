import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ResumableMediaStore,
  buildMediaCastPlan,
  parseByteRange,
  pickAdaptiveChunkSize,
  renderResilientMediaViewerHtml,
  resolveConfinedPath,
  validateMediaFilename,
} from './mediaCastEngine.ts';

test('validateMediaFilename accepts video, photo, and music and blocks unsafe or unsupported types', () => {
  const vid = validateMediaFilename('Holiday Clip 4K.mp4');
  assert.equal(vid.ok, true);
  if (vid.ok) {
    assert.equal(vid.kind, 'video');
    assert.equal(vid.mime, 'video/mp4');
  }

  const img = validateMediaFilename('sunset_photo.webp');
  assert.equal(img.ok, true);
  if (img.ok) {
    assert.equal(img.kind, 'image');
    assert.equal(img.mime, 'image/webp');
  }

  const aud = validateMediaFilename('track01.flac');
  assert.equal(aud.ok, true);
  if (aud.ok) {
    assert.equal(aud.kind, 'audio');
    assert.equal(aud.mime, 'audio/flac');
  }

  const bad = validateMediaFilename('payload.exe');
  assert.equal(bad.ok, false);
});

test('resolveConfinedPath blocks directory traversal attempts', () => {
  const base = path.join(os.tmpdir(), 'ssj-confine-test');
  const safe = resolveConfinedPath(base, 'movie.mp4');
  assert.ok(safe && safe.startsWith(path.resolve(base) + path.sep));
  assert.equal(resolveConfinedPath(base, '..'), null);
  assert.equal(resolveConfinedPath(base, '.'), null);
});

test('parseByteRange serves bounded 206 Partial Content for Smart TV streams and 416 on invalid bounds', () => {
  const fileSize = 10 * 1024 * 1024; // 10 MiB

  // Open-ended Smart TV request `bytes=0-` gets bounded to 2 MiB window to prevent TV buffer overflow
  const openRange = parseByteRange('bytes=0-', fileSize, { kind: 'video' });
  assert.equal(openRange.status, 206);
  assert.equal(openRange.start, 0);
  assert.equal(openRange.chunkSize, 2 * 1024 * 1024);
  assert.equal(openRange.contentRange, `bytes 0-${2 * 1024 * 1024 - 1}/${fileSize}`);

  // Explicit byte window
  const midRange = parseByteRange('bytes=1000-1999', fileSize, { kind: 'audio' });
  assert.equal(midRange.status, 206);
  assert.equal(midRange.chunkSize, 1000);
  assert.equal(midRange.contentRange, `bytes 1000-1999/${fileSize}`);

  // Suffix range
  const suffix = parseByteRange('bytes=-512', fileSize);
  assert.equal(suffix.status, 206);
  assert.equal(suffix.start, fileSize - 512);
  assert.equal(suffix.end, fileSize - 1);

  // Out-of-bounds triggers 416
  const oob = parseByteRange(`bytes=${fileSize + 50}-`, fileSize);
  assert.equal(oob.status, 416);
  assert.equal(oob.contentRange, `bytes */${fileSize}`);
});

test('ResumableMediaStore supports interrupted upload recovery, atomic assembly, listing, and deletion', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ssj-media-store-'));
  try {
    const store = new ResumableMediaStore(tmpRoot);
    const payload = Buffer.alloc(40 * 1024, 0x42);
    payload.write('SSJ-VIDEO-HEADER', 0);
    payload.write('SSJ-VIDEO-TAIL', payload.length - 14);

    // 1. Start chunked upload (16 KiB chunks => 3 chunks)
    const init1 = store.initUpload({
      filename: 'family_movie.mp4',
      totalSize: payload.length,
      chunkSize: 16 * 1024,
    });
    assert.equal(init1.ok, true);
    if (!init1.ok) return;
    const { uploadId, totalChunks } = init1.session;
    assert.equal(totalChunks, 3);

    // 2. Upload chunk 0 and chunk 2 (simulating Wi-Fi interruption on chunk 1!)
    const c0 = store.writeChunk(uploadId, 0, payload.subarray(0, 16 * 1024));
    assert.equal(c0.ok, true);
    const c2 = store.writeChunk(uploadId, 2, payload.subarray(32 * 1024));
    assert.equal(c2.ok, true);

    // 3. Attempt premature assembly -> reports exact missing chunk [1]
    const incomplete = store.assembleUpload(uploadId);
    assert.equal(incomplete.ok, false);
    if (!incomplete.ok) {
      assert.equal(incomplete.status, 409);
      assert.deepEqual(incomplete.missingChunks, [1]);
    }

    // 4. Resume session -> reports chunks [0, 2] already present
    const resumed = store.initUpload({
      filename: 'family_movie.mp4',
      totalSize: payload.length,
      chunkSize: 16 * 1024,
      uploadId,
    });
    assert.equal(resumed.ok, true);
    if (resumed.ok) {
      assert.equal(resumed.resumed, true);
      assert.deepEqual(resumed.session.receivedChunks, [0, 2]);
    }

    // 5. Upload missing chunk 1 & complete atomic assembly
    const c1 = store.writeChunk(uploadId, 1, payload.subarray(16 * 1024, 32 * 1024));
    assert.equal(c1.ok, true);
    const done = store.assembleUpload(uploadId);
    assert.equal(done.ok, true);
    if (done.ok) {
      assert.equal(done.item.filename, 'family_movie.mp4');
      assert.equal(done.item.size, payload.length);
      assert.equal(done.item.kind, 'video');
    }

    // 6. Verify assembled bytes match original identically
    const resolved = store.resolveMediaFile('family_movie.mp4');
    assert.ok(resolved);
    assert.deepEqual(fs.readFileSync(resolved!.path), payload);

    // 7. Verify listing and deletion
    assert.equal(store.listMedia().length, 1);
    assert.equal(store.deleteMedia('family_movie.mp4'), true);
    assert.equal(store.listMedia().length, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('buildMediaCastPlan and renderResilientMediaViewerHtml include auto-recovery and safe encoding', () => {
  const plan = buildMediaCastPlan('lg', 'http://192.168.1.50:3000', 'Summer Trip.mp4');
  assert.equal(plan.targetUrl, 'http://192.168.1.50:3000/media_view/Summer_Trip.mp4');
  assert.equal(plan.actionPayload.action, 'open_url');

  const html = renderResilientMediaViewerHtml('Summer_Trip.mp4', 'video', 'video/mp4');
  assert.ok(html.includes('recoverStream'));
  assert.ok(html.includes('wakeLock'));
  assert.ok(html.includes('/media_raw/Summer_Trip.mp4'));
});

test('ResumableMediaStore enforces per-file size cap, disk quota, concurrent session cap, chunk bounds, and TTL expiration before allocating storage', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ssj-bounded-store-'));
  try {
    let nowMs = 1_000_000;
    const store = new ResumableMediaStore(tmpRoot, {
      maxUploadBytes: 200 * 1024, // 200 KiB per file
      maxLibraryQuotaBytes: 300 * 1024, // 300 KiB total disk quota
      maxConcurrentSessions: 2,
      sessionTtlMs: 60_000,
      now: () => nowMs,
    });

    assert.equal(pickAdaptiveChunkSize(5 * 1024 * 1024), 512 * 1024);
    assert.equal(pickAdaptiveChunkSize(500 * 1024 * 1024), 1024 * 1024);

    // 1. Oversized upload metadata is rejected with 413 BEFORE creating any chunk directory
    const oversized = store.initUpload({
      filename: 'huge_movie.mp4',
      totalSize: 250 * 1024,
    });
    assert.equal(oversized.ok, false);
    if (!oversized.ok) assert.equal(oversized.status, 413);
    assert.deepEqual(fs.readdirSync(path.join(tmpRoot, '.chunks')), []);

    // 2. Start 2 concurrent sessions within quota (120 KiB + 120 KiB = 240 KiB <= 300 KiB)
    const s1 = store.initUpload({ filename: 'clip1.mp4', totalSize: 120 * 1024, chunkSize: 64 * 1024 });
    const s2 = store.initUpload({ filename: 'clip2.mp4', totalSize: 120 * 1024, chunkSize: 64 * 1024 });
    assert.equal(s1.ok, true);
    assert.equal(s2.ok, true);

    // 3. Third concurrent session rejected with 429
    const s3 = store.initUpload({ filename: 'clip3.mp4', totalSize: 32 * 1024 });
    assert.equal(s3.ok, false);
    if (!s3.ok) assert.equal(s3.status, 429);

    // 4. Oversized chunk beyond expected tail size is rejected with 413
    if (s1.ok) {
      // Chunk 1 is tail of 120 KiB with 64 KiB chunkSize => expected max is 56 KiB
      const badTail = store.writeChunk(s1.session.uploadId, 1, Buffer.alloc(60 * 1024, 1));
      assert.equal(badTail.ok, false);
      if (!badTail.ok) assert.equal(badTail.status, 413);
    }

    // 5. Advance clock past TTL -> abandoned sessions & chunk dirs are automatically pruned!
    nowMs += 65_000;
    const pruned = store.pruneExpiredSessions();
    assert.equal(pruned, 2);
    assert.deepEqual(fs.readdirSync(path.join(tmpRoot, '.chunks')), []);

    // 6. Total disk quota rejects uploads that exceed maxLibraryQuotaBytes (507)
    const a1 = store.initUpload({ filename: 'big1.mp4', totalSize: 180 * 1024 });
    assert.equal(a1.ok, true);
    const a2 = store.initUpload({ filename: 'big2.mp4', totalSize: 180 * 1024 });
    assert.equal(a2.ok, false);
    if (!a2.ok) assert.equal(a2.status, 507);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
