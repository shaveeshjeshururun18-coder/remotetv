import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { escapeXml, sanitizeFilename, type TvBrand } from './tvState.ts';

export type MediaKind = 'video' | 'audio' | 'image';

export const ALLOWED_MEDIA_MIME: Record<string, { mime: string; kind: MediaKind }> = {
  '.mp4': { mime: 'video/mp4', kind: 'video' },
  '.m4v': { mime: 'video/mp4', kind: 'video' },
  '.webm': { mime: 'video/webm', kind: 'video' },
  '.mov': { mime: 'video/quicktime', kind: 'video' },
  '.mkv': { mime: 'video/x-matroska', kind: 'video' },
  '.avi': { mime: 'video/x-msvideo', kind: 'video' },
  '.ts': { mime: 'video/mp2t', kind: 'video' },
  '.mp3': { mime: 'audio/mpeg', kind: 'audio' },
  '.wav': { mime: 'audio/wav', kind: 'audio' },
  '.aac': { mime: 'audio/aac', kind: 'audio' },
  '.flac': { mime: 'audio/flac', kind: 'audio' },
  '.ogg': { mime: 'audio/ogg', kind: 'audio' },
  '.m4a': { mime: 'audio/mp4', kind: 'audio' },
  '.opus': { mime: 'audio/opus', kind: 'audio' },
  '.jpg': { mime: 'image/jpeg', kind: 'image' },
  '.jpeg': { mime: 'image/jpeg', kind: 'image' },
  '.png': { mime: 'image/png', kind: 'image' },
  '.webp': { mime: 'image/webp', kind: 'image' },
  '.gif': { mime: 'image/gif', kind: 'image' },
  '.bmp': { mime: 'image/bmp', kind: 'image' },
  '.avif': { mime: 'image/avif', kind: 'image' },
};

export const DEFAULT_MAX_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MiB default per-file cap
export const MAX_UPLOAD_BYTES = DEFAULT_MAX_UPLOAD_BYTES;
export const DEFAULT_LIBRARY_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GiB total disk quota across library + active uploads
export const DEFAULT_MAX_CONCURRENT_SESSIONS = 3; // Max simultaneous resumable upload sessions
export const DEFAULT_SESSION_TTL_MS = 15 * 60 * 1000; // Expire abandoned chunk sessions after 15 minutes
export const DEFAULT_CHUNK_BYTES = 512 * 1024; // 512 KiB default for fast Wi-Fi resume
export const MAX_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB per-chunk cap keeps server RAM flat
export const TV_STREAM_MAX_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB window prevents Smart TV buffer overflow

export function pickAdaptiveChunkSize(totalSize: number): number {
  const bytes = Math.max(0, Math.floor(Number(totalSize) || 0));
  if (bytes >= 8 * 1024 * 1024 * 1024) return 4 * 1024 * 1024; // >= 8 GiB -> 4 MiB chunks
  if (bytes >= 1024 * 1024 * 1024) return 2 * 1024 * 1024;     // >= 1 GiB -> 2 MiB chunks
  if (bytes >= 100 * 1024 * 1024) return 1024 * 1024;          // >= 100 MiB -> 1 MiB chunks
  return DEFAULT_CHUNK_BYTES;                                   // < 100 MiB -> 512 KiB chunks
}

export interface ValidatedMediaFile {
  ok: true;
  safeName: string;
  ext: string;
  mime: string;
  kind: MediaKind;
}

export interface InvalidMediaFile {
  ok: false;
  error: string;
}

export function validateMediaFilename(rawFilename: string): ValidatedMediaFile | InvalidMediaFile {
  const safeName = sanitizeFilename(String(rawFilename || ''));
  const ext = path.extname(safeName).toLowerCase();
  const entry = ALLOWED_MEDIA_MIME[ext];
  if (!entry) {
    return {
      ok: false,
      error: `Unsupported media file type (${ext || 'unknown'}). Upload a Video, Photo, or Music file.`,
    };
  }
  return {
    ok: true,
    safeName,
    ext,
    mime: entry.mime,
    kind: entry.kind,
  };
}

export function getMediaMimeInfo(filename: string): { mime: string; kind: MediaKind } {
  const ext = path.extname(filename).toLowerCase();
  return ALLOWED_MEDIA_MIME[ext] || { mime: 'application/octet-stream', kind: 'video' };
}

export function resolveConfinedPath(baseDir: string, entryName: string): string | null {
  const resolvedBase = path.resolve(baseDir);
  const cleaned = path.basename(String(entryName || '').replace(/[\\/]+/g, ''));
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  const target = path.resolve(resolvedBase, cleaned);
  if (!target.startsWith(resolvedBase + path.sep)) return null;
  return target;
}

export interface ByteRangeResult {
  status: 200 | 206 | 416;
  start: number;
  end: number;
  chunkSize: number;
  totalSize: number;
  contentRange?: string;
}

/**
 * RFC 7233 byte-range parser tuned for Smart TV media renderers (LG webOS, Tizen, Android TV, Roku).
 * Bounds open-ended video/audio ranges (e.g. `bytes=0-`) to a safe 2 MiB Smart TV buffer window
 * so slow Wi-Fi or tight TV decoders never overflow and drop the stream.
 */
export function parseByteRange(
  rangeHeader: string | undefined,
  fileSize: number,
  options?: { maxOpenChunkBytes?: number; kind?: MediaKind }
): ByteRangeResult {
  const totalSize = Math.max(0, Math.floor(fileSize));
  if (totalSize === 0) {
    return { status: 200, start: 0, end: 0, chunkSize: 0, totalSize: 0 };
  }
  if (!rangeHeader || !rangeHeader.trim()) {
    return {
      status: 200,
      start: 0,
      end: totalSize - 1,
      chunkSize: totalSize,
      totalSize,
    };
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return {
      status: 416,
      start: 0,
      end: 0,
      chunkSize: 0,
      totalSize,
      contentRange: `bytes */${totalSize}`,
    };
  }

  const rawStart = match[1];
  const rawEnd = match[2];
  let start: number;
  let end: number;

  if (rawStart === '' && rawEnd === '') {
    return {
      status: 416,
      start: 0,
      end: 0,
      chunkSize: 0,
      totalSize,
      contentRange: `bytes */${totalSize}`,
    };
  }

  if (rawStart === '') {
    // Suffix range: bytes=-500 -> last 500 bytes
    const suffixLen = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
      return { status: 416, start: 0, end: 0, chunkSize: 0, totalSize, contentRange: `bytes */${totalSize}` };
    }
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    const hasExplicitEnd = rawEnd !== '';
    const maxWindow =
      options?.maxOpenChunkBytes ??
      (options?.kind === 'image' ? totalSize : TV_STREAM_MAX_CHUNK_BYTES);
    end = hasExplicitEnd
      ? Math.min(totalSize - 1, Number.parseInt(rawEnd, 10))
      : Math.min(totalSize - 1, start + Math.max(65536, maxWindow) - 1);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return {
      status: 416,
      start: 0,
      end: 0,
      chunkSize: 0,
      totalSize,
      contentRange: `bytes */${totalSize}`,
    };
  }

  return {
    status: 206,
    start,
    end,
    chunkSize: end - start + 1,
    totalSize,
    contentRange: `bytes ${start}-${end}/${totalSize}`,
  };
}

export interface UploadSession {
  uploadId: string;
  fileName: string;
  finalName: string;
  mime: string;
  kind: MediaKind;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
  createdAt: number;
  updatedAt: number;
}

export interface MediaLibraryItem {
  filename: string;
  size: number;
  mime: string;
  kind: MediaKind;
  updatedAt: number;
  viewUrl: string;
  rawUrl: string;
}

export interface ResumableMediaStoreOptions {
  maxUploadBytes?: number;
  maxLibraryQuotaBytes?: number;
  maxConcurrentSessions?: number;
  sessionTtlMs?: number;
  now?: () => number;
}

export interface MediaQuotaSnapshot {
  usedLibraryBytes: number;
  reservedSessionBytes: number;
  activeSessions: number;
  maxUploadBytes: number;
  maxLibraryQuotaBytes: number;
  maxConcurrentSessions: number;
  sessionTtlMs: number;
}

const UPLOAD_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export class ResumableMediaStore {
  private readonly mediaDir: string;
  private readonly tempDir: string;
  private readonly maxUploadBytes: number;
  private readonly maxLibraryQuotaBytes: number;
  private readonly maxConcurrentSessions: number;
  private readonly sessionTtlMs: number;
  private readonly now: () => number;
  private readonly sessions = new Map<string, UploadSession>();

  constructor(mediaDir: string, tempDirOrOptions?: string | ResumableMediaStoreOptions, maybeOptions?: ResumableMediaStoreOptions) {
    const tempDir = typeof tempDirOrOptions === 'string' ? tempDirOrOptions : undefined;
    const opts = typeof tempDirOrOptions === 'object' ? tempDirOrOptions : (maybeOptions || {});

    this.mediaDir = path.resolve(mediaDir);
    this.tempDir = path.resolve(tempDir || path.join(this.mediaDir, '.chunks'));

    const envMaxUpload = Number(process.env.REMOTETV_MAX_UPLOAD_BYTES);
    const envMaxQuota = Number(process.env.REMOTETV_MAX_LIBRARY_QUOTA_BYTES);

    this.maxUploadBytes = Math.max(
      16 * 1024,
      Math.floor(
        opts.maxUploadBytes ??
          (Number.isFinite(envMaxUpload) && envMaxUpload > 0 ? envMaxUpload : DEFAULT_MAX_UPLOAD_BYTES)
      )
    );
    this.maxLibraryQuotaBytes = Math.max(
      this.maxUploadBytes,
      Math.floor(
        opts.maxLibraryQuotaBytes ??
          (Number.isFinite(envMaxQuota) && envMaxQuota > 0 ? envMaxQuota : DEFAULT_LIBRARY_QUOTA_BYTES)
      )
    );
    this.maxConcurrentSessions = Math.max(1, Math.floor(opts.maxConcurrentSessions ?? DEFAULT_MAX_CONCURRENT_SESSIONS));
    this.sessionTtlMs = Math.max(1000, Math.floor(opts.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS));
    this.now = opts.now ?? (() => Date.now());

    fs.mkdirSync(this.mediaDir, { recursive: true });
    fs.mkdirSync(this.tempDir, { recursive: true });
  }

  private isValidUploadId(id: string): boolean {
    return UPLOAD_ID_RE.test(id);
  }

  private getSessionDir(uploadId: string): string | null {
    if (!this.isValidUploadId(uploadId)) return null;
    return resolveConfinedPath(this.tempDir, uploadId);
  }

  /**
   * Expires abandoned upload sessions whose updatedAt exceeds sessionTtlMs and
   * deletes their chunk directories from disk.
   */
  pruneExpiredSessions(): number {
    const cutoff = this.now() - this.sessionTtlMs;
    let removed = 0;
    for (const [uploadId, session] of this.sessions.entries()) {
      if (session.updatedAt < cutoff) {
        const dir = this.getSessionDir(uploadId);
        if (dir) {
          try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
        }
        this.sessions.delete(uploadId);
        removed++;
      }
    }
    return removed;
  }

  private calculateLibraryBytes(): number {
    return this.listMedia().reduce((sum, item) => sum + item.size, 0);
  }

  private calculateReservedSessionBytes(excludeUploadId?: string): number {
    let total = 0;
    for (const [id, s] of this.sessions.entries()) {
      if (excludeUploadId && id === excludeUploadId) continue;
      total += s.totalSize;
    }
    return total;
  }

  getQuotaStatus(): MediaQuotaSnapshot {
    this.pruneExpiredSessions();
    return {
      usedLibraryBytes: this.calculateLibraryBytes(),
      reservedSessionBytes: this.calculateReservedSessionBytes(),
      activeSessions: this.sessions.size,
      maxUploadBytes: this.maxUploadBytes,
      maxLibraryQuotaBytes: this.maxLibraryQuotaBytes,
      maxConcurrentSessions: this.maxConcurrentSessions,
      sessionTtlMs: this.sessionTtlMs,
    };
  }

  initUpload(params: {
    filename: string;
    totalSize: number;
    chunkSize?: number;
    uploadId?: string;
  }): { ok: true; session: UploadSession; resumed: boolean } | { ok: false; status: number; error: string } {
    this.pruneExpiredSessions();

    const validated = validateMediaFilename(params.filename);
    if (!validated.ok) {
      return { ok: false, status: 400, error: validated.error };
    }

    const totalSize = Math.floor(Number(params.totalSize));
    if (!Number.isSafeInteger(totalSize) || totalSize <= 0) {
      return {
        ok: false,
        status: 400,
        error: 'File size must be greater than 0 bytes.',
      };
    }

    // Reject oversized upload metadata BEFORE allocating any directories or session slots
    if (totalSize > this.maxUploadBytes) {
      const maxMb = Math.round(this.maxUploadBytes / (1024 * 1024));
      return {
        ok: false,
        status: 413,
        error: `File exceeds the maximum upload limit of ${maxMb} MiB (${this.maxUploadBytes} bytes).`,
      };
    }

    const requestedChunk = Number(params.chunkSize);
    const chunkSize = Math.max(
      16 * 1024,
      Math.min(
        MAX_CHUNK_BYTES,
        Math.floor(Number.isFinite(requestedChunk) && requestedChunk > 0 ? requestedChunk : pickAdaptiveChunkSize(totalSize))
      )
    );
    const totalChunks = Math.max(1, Math.ceil(totalSize / chunkSize));

    // Resume existing upload session if caller provides matching uploadId
    if (params.uploadId && this.isValidUploadId(params.uploadId)) {
      const existing = this.sessions.get(params.uploadId);
      if (
        existing &&
        existing.fileName === validated.safeName &&
        existing.totalSize === totalSize &&
        existing.totalChunks === totalChunks
      ) {
        existing.updatedAt = this.now();
        existing.receivedChunks = this.scanReceivedChunks(params.uploadId, totalChunks);
        return { ok: true, session: { ...existing }, resumed: true };
      }
    }

    // Enforce concurrent session limit BEFORE creating chunk directories
    if (this.sessions.size >= this.maxConcurrentSessions) {
      return {
        ok: false,
        status: 429,
        error: `Too many concurrent upload sessions (limit: ${this.maxConcurrentSessions}). Finish or wait for an active upload to expire.`,
      };
    }

    // Enforce total library + reserved upload quota BEFORE allocating storage
    const existingTarget = this.resolveMediaFile(validated.safeName);
    const replacedBytes = existingTarget ? existingTarget.size : 0;
    const projectedBytes =
      Math.max(0, this.calculateLibraryBytes() - replacedBytes) +
      this.calculateReservedSessionBytes() +
      totalSize;

    if (projectedBytes > this.maxLibraryQuotaBytes) {
      const quotaMb = Math.round(this.maxLibraryQuotaBytes / (1024 * 1024));
      return {
        ok: false,
        status: 507,
        error: `Media library storage quota (${quotaMb} MiB) exceeded. Delete older cast files before uploading more.`,
      };
    }

    const uploadId =
      params.uploadId && this.isValidUploadId(params.uploadId)
        ? params.uploadId
        : `up_${crypto.randomBytes(8).toString('hex')}`;

    const sessionDir = this.getSessionDir(uploadId);
    if (!sessionDir) {
      return { ok: false, status: 400, error: 'Invalid upload session identifier.' };
    }
    fs.mkdirSync(sessionDir, { recursive: true });

    const now = this.now();
    const session: UploadSession = {
      uploadId,
      fileName: validated.safeName,
      finalName: validated.safeName,
      mime: validated.mime,
      kind: validated.kind,
      totalSize,
      chunkSize,
      totalChunks,
      receivedChunks: this.scanReceivedChunks(uploadId, totalChunks),
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(uploadId, session);
    return { ok: true, session: { ...session }, resumed: session.receivedChunks.length > 0 };
  }

  private scanReceivedChunks(uploadId: string, totalChunks: number): number[] {
    const dir = this.getSessionDir(uploadId);
    if (!dir || !fs.existsSync(dir)) return [];
    const found: number[] = [];
    const entries = fs.readdirSync(dir);
    for (const name of entries) {
      const m = /^chunk_(\d+)\.part$/.exec(name);
      if (!m) continue;
      const idx = Number.parseInt(m[1], 10);
      if (idx >= 0 && idx < totalChunks) found.push(idx);
    }
    found.sort((a, b) => a - b);
    return found;
  }

  getUploadStatus(uploadId: string): UploadSession | null {
    this.pruneExpiredSessions();
    const session = this.sessions.get(uploadId);
    if (!session) return null;
    session.receivedChunks = this.scanReceivedChunks(uploadId, session.totalChunks);
    return { ...session };
  }

  writeChunk(
    uploadId: string,
    chunkIndex: number,
    data: Buffer
  ): { ok: true; chunkIndex: number; receivedCount: number; totalChunks: number } | { ok: false; status: number; error: string } {
    this.pruneExpiredSessions();
    const session = this.sessions.get(uploadId);
    if (!session) {
      return { ok: false, status: 404, error: 'Upload session expired or not found.' };
    }
    const idx = Math.floor(Number(chunkIndex));
    if (!Number.isFinite(idx) || idx < 0 || idx >= session.totalChunks) {
      return { ok: false, status: 400, error: `Chunk index ${chunkIndex} out of bounds.` };
    }
    const expectedMaxBytes =
      idx === session.totalChunks - 1
        ? session.totalSize - idx * session.chunkSize
        : session.chunkSize;
    if (!Buffer.isBuffer(data) || data.length === 0 || data.length > MAX_CHUNK_BYTES || data.length > expectedMaxBytes) {
      return {
        ok: false,
        status: data.length > expectedMaxBytes ? 413 : 400,
        error: `Invalid chunk payload size (got ${Buffer.isBuffer(data) ? data.length : 0}, max ${expectedMaxBytes} bytes).`,
      };
    }

    const dir = this.getSessionDir(uploadId);
    if (!dir) {
      return { ok: false, status: 400, error: 'Invalid upload directory.' };
    }
    fs.mkdirSync(dir, { recursive: true });

    const chunkPath = resolveConfinedPath(dir, `chunk_${idx}.part`);
    const tmpChunkPath = resolveConfinedPath(dir, `chunk_${idx}.tmp`);
    if (!chunkPath || !tmpChunkPath) {
      return { ok: false, status: 400, error: 'Invalid chunk path.' };
    }

    // Atomic per-chunk write prevents half-written chunks on Wi-Fi disconnect
    try {
      fs.writeFileSync(tmpChunkPath, data);
      fs.renameSync(tmpChunkPath, chunkPath);
    } catch (err: unknown) {
      try { fs.unlinkSync(tmpChunkPath); } catch {}
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOSPC') {
        return { ok: false, status: 507, error: 'Not enough free disk space on the host device to store this file.' };
      }
      throw err;
    }

    if (!session.receivedChunks.includes(idx)) {
      session.receivedChunks.push(idx);
      session.receivedChunks.sort((a, b) => a - b);
    }
    session.updatedAt = this.now();
    return {
      ok: true,
      chunkIndex: idx,
      receivedCount: session.receivedChunks.length,
      totalChunks: session.totalChunks,
    };
  }

  assembleUpload(
    uploadId: string
  ): { ok: true; item: MediaLibraryItem } | { ok: false; status: number; error: string; missingChunks?: number[] } {
    this.pruneExpiredSessions();
    const session = this.sessions.get(uploadId);
    if (!session) {
      return { ok: false, status: 404, error: 'Upload session not found.' };
    }
    const dir = this.getSessionDir(uploadId);
    if (!dir || !fs.existsSync(dir)) {
      return { ok: false, status: 404, error: 'Chunk storage not found.' };
    }

    const missingChunks: number[] = [];
    for (let i = 0; i < session.totalChunks; i++) {
      const p = resolveConfinedPath(dir, `chunk_${i}.part`);
      if (!p || !fs.existsSync(p)) {
        missingChunks.push(i);
      }
    }
    if (missingChunks.length > 0) {
      return {
        ok: false,
        status: 409,
        error: `Upload incomplete: missing ${missingChunks.length} chunk(s). Resume upload to recover.`,
        missingChunks,
      };
    }

    const finalTarget = resolveConfinedPath(this.mediaDir, session.finalName);
    const assemblingTarget = resolveConfinedPath(this.tempDir, `assembling_${uploadId}.bin`);
    if (!finalTarget || !assemblingTarget) {
      return { ok: false, status: 400, error: 'Invalid target file path.' };
    }

    const fd = fs.openSync(assemblingTarget, 'w');
    let assembledBytes = 0;
    try {
      for (let i = 0; i < session.totalChunks; i++) {
        const p = resolveConfinedPath(dir, `chunk_${i}.part`)!;
        const buf = fs.readFileSync(p);
        fs.writeSync(fd, buf);
        assembledBytes += buf.length;
      }
    } catch (err: unknown) {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(assemblingTarget); } catch {}
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOSPC') {
        return { ok: false, status: 507, error: 'Not enough free disk space on the host device to finish assembling this file.' };
      }
      throw err;
    }
    fs.closeSync(fd);

    if (assembledBytes !== session.totalSize) {
      try { fs.unlinkSync(assemblingTarget); } catch {}
      return {
        ok: false,
        status: 409,
        error: `Size mismatch (${assembledBytes} vs ${session.totalSize} bytes). Please retry missing chunks.`,
      };
    }

    // Atomic swap ensures Smart TVs never read a partially written media file
    fs.renameSync(assemblingTarget, finalTarget);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    this.sessions.delete(uploadId);

    const encoded = encodeURIComponent(session.finalName);
    return {
      ok: true,
      item: {
        filename: session.finalName,
        size: assembledBytes,
        mime: session.mime,
        kind: session.kind,
        updatedAt: Date.now(),
        viewUrl: `/media_view/${encoded}`,
        rawUrl: `/media_raw/${encoded}`,
      },
    };
  }

  listMedia(): MediaLibraryItem[] {
    if (!fs.existsSync(this.mediaDir)) return [];
    const entries = fs.readdirSync(this.mediaDir, { withFileTypes: true });
    const items: MediaLibraryItem[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const validated = validateMediaFilename(entry.name);
      if (!validated.ok) continue;
      const fullPath = resolveConfinedPath(this.mediaDir, entry.name);
      if (!fullPath) continue;
      try {
        const stat = fs.statSync(fullPath);
        const encoded = encodeURIComponent(entry.name);
        items.push({
          filename: entry.name,
          size: stat.size,
          mime: validated.mime,
          kind: validated.kind,
          updatedAt: stat.mtimeMs,
          viewUrl: `/media_view/${encoded}`,
          rawUrl: `/media_raw/${encoded}`,
        });
      } catch {}
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  deleteMedia(filename: string): boolean {
    const safeName = sanitizeFilename(filename);
    const fullPath = resolveConfinedPath(this.mediaDir, safeName);
    if (!fullPath || !fs.existsSync(fullPath)) return false;
    fs.unlinkSync(fullPath);
    return true;
  }

  resolveMediaFile(filename: string): { path: string; safeName: string; size: number; mime: string; kind: MediaKind } | null {
    const validated = validateMediaFilename(filename);
    if (!validated.ok) return null;
    const fullPath = resolveConfinedPath(this.mediaDir, validated.safeName);
    if (!fullPath || !fs.existsSync(fullPath)) return null;
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return null;
    return {
      path: fullPath,
      safeName: validated.safeName,
      size: stat.size,
      mime: validated.mime,
      kind: validated.kind,
    };
  }
}

export interface MediaCastPlan {
  brand: TvBrand;
  method: string;
  targetUrl: string;
  fallbackRawUrl: string;
  actionPayload: { action: 'open_url'; url: string };
  note: string;
}

export function buildMediaCastPlan(
  brand: TvBrand,
  originUrl: string,
  filename: string
): MediaCastPlan {
  const safeName = sanitizeFilename(filename);
  const encoded = encodeURIComponent(safeName);
  const base = originUrl.replace(/\/$/, '');
  const viewUrl = `${base}/media_view/${encoded}`;
  const rawUrl = `${base}/media_raw/${encoded}`;
  const { kind } = getMediaMimeInfo(safeName);

  switch (brand) {
    case 'lg':
      return {
        brand,
        method: 'LG webOS Browser + Auto-Resume HTTP 206 Player',
        targetUrl: viewUrl,
        fallbackRawUrl: rawUrl,
        actionPayload: { action: 'open_url', url: viewUrl },
        note: `Streams ${kind} via chunked 206 Partial Content with stall recovery on webOS.`,
      };
    case 'androidtv':
    case 'firetv':
    case 'mitv':
      return {
        brand,
        method: 'ADB VIEW Intent + Range Stream Player',
        targetUrl: viewUrl,
        fallbackRawUrl: rawUrl,
        actionPayload: { action: 'open_url', url: viewUrl },
        note: `Opens resilient ${kind} player via ADB VIEW intent with keep-alive range recovery.`,
      };
    case 'samsung':
    case 'sony':
    case 'roku':
    case 'hisense':
    default:
      return {
        brand,
        method: 'Universal Smart TV Auto-Resume Stream Player',
        targetUrl: viewUrl,
        fallbackRawUrl: rawUrl,
        actionPayload: { action: 'open_url', url: viewUrl },
        note: `Delivers ${kind} using RFC 7233 206 byte ranges and automatic stall recovery.`,
      };
  }
}

/**
 * Generates the Smart TV fullscreen player page (/media_view/:filename) with:
 * - Automatic stall/error recovery resuming from last played timestamp
 * - Exponential backoff reconnect when Wi-Fi blips
 * - Screen Wake Lock request so TVs/phones don't sleep mid-playback
 * - Autoplay fallback overlay if TV browser requires an OK click
 */
export function renderResilientMediaViewerHtml(safeName: string, kind: MediaKind, mime: string): string {
  const escapedTitle = escapeXml(safeName);
  const rawUrl = `/media_raw/${encodeURIComponent(safeName)}`;
  const safeJsonUrl = JSON.stringify(rawUrl);
  const safeJsonMime = JSON.stringify(mime);

  if (kind === 'image') {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapedTitle}</title><style>*{margin:0;padding:0;box-sizing:border-box;}html,body{width:100vw;height:100vh;background:#000;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#fff;}#wrap{width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;position:relative;}img{max-width:100vw;max-height:100vh;object-fit:contain;transition:opacity .2s;}#hud{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:999px;background:rgba(12,15,24,.82);border:1px solid rgba(255,255,255,.15);font-size:13px;opacity:0;transition:opacity .25s;pointer-events:none;}#hud.show{opacity:1;}</style></head><body><div id="wrap"><img id="photoEl" alt="${escapedTitle}" src="${rawUrl}"><div id="hud">Reconnecting photo stream…</div></div><script>(function(){const img=document.getElementById('photoEl');const hud=document.getElementById('hud');const base=${safeJsonUrl};let tries=0;img.addEventListener('error',()=>{if(tries>=6){hud.textContent='Connection lost — press OK to reload';hud.classList.add('show');return;}tries++;hud.textContent='Recovering photo ('+tries+'/6)…';hud.classList.add('show');setTimeout(()=>{img.src=base+'?retry='+Date.now();},Math.min(5000,700*tries));});img.addEventListener('load',()=>{tries=0;hud.classList.remove('show');});if(navigator.wakeLock){navigator.wakeLock.request('screen').catch(()=>{});}document.addEventListener('keydown',(e)=>{if(e.key==='Enter')img.src=base+'?retry='+Date.now();});})();</script></body></html>`;
  }

  const isAudio = kind === 'audio';
  const mediaMarkup = isAudio
    ? `<div id="audioCard"><div id="audioBadge">DIRECT TV AUDIO STREAM</div><div id="audioTitle">${escapedTitle}</div><audio id="player" autoplay controls preload="auto"></audio></div>`
    : `<video id="player" autoplay controls playsinline preload="auto"></video>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapedTitle}</title><style>*{margin:0;padding:0;box-sizing:border-box;}html,body{width:100vw;height:100vh;background:#000;overflow:hidden;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;}body{display:flex;align-items:center;justify-content:center;position:relative;}video{width:100vw;height:100vh;object-fit:contain;background:#000;}#audioCard{width:min(680px,90vw);padding:32px;border-radius:24px;background:linear-gradient(180deg,#121724,#0a0d16);border:1px solid rgba(56,189,248,.28);text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.75);}#audioBadge{font-size:11px;letter-spacing:.16em;color:#38bdf8;font-weight:700;margin-bottom:10px;}#audioTitle{font-size:24px;font-weight:700;margin-bottom:24px;word-break:break-word;}audio{width:100%;}#statusHud{position:fixed;top:20px;left:50%;transform:translateX(-50%);padding:8px 16px;border-radius:999px;background:rgba(11,15,24,.92);border:1px solid rgba(56,189,248,.45);color:#e2e8f0;font-size:13px;font-weight:600;opacity:0;transition:opacity .2s;z-index:20;pointer-events:none;}#statusHud.show{opacity:1;}#resumeOverlay{position:fixed;inset:0;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.55);z-index:30;}#resumeOverlay.show{display:flex;}#resumeBtn{padding:14px 28px;border-radius:14px;border:1px solid rgba(56,189,248,.7);background:#0A84FF;color:#fff;font-size:16px;font-weight:700;cursor:pointer;}</style></head><body>${mediaMarkup}<div id="statusHud">Buffering…</div><div id="resumeOverlay"><button id="resumeBtn" type="button">Press OK to Play</button></div><script>(function(){const el=document.getElementById('player');const hud=document.getElementById('statusHud');const overlay=document.getElementById('resumeOverlay');const resumeBtn=document.getElementById('resumeBtn');const baseUrl=${safeJsonUrl};const mimeType=${safeJsonMime};let lastGoodTime=0;let retries=0;let stallTimer=null;let recovering=false;function showHud(msg,autoHide){hud.textContent=msg;hud.classList.add('show');clearTimeout(hud._t);if(autoHide){hud._t=setTimeout(()=>hud.classList.remove('show'),2200);}}function attachSrc(resumeAt){const src=resumeAt>0?(baseUrl+'?r='+Date.now()+'#t='+resumeAt.toFixed(1)):baseUrl;el.src=src;el.type=mimeType;el.load();}function tryPlay(){const p=el.play();if(p&&typeof p.catch==='function'){p.then(()=>{overlay.classList.remove('show');}).catch(()=>{overlay.classList.add('show');});}}function recoverStream(reason){if(recovering)return;if(retries>=8){showHud('Stream paused by network — press OK to retry',false);overlay.classList.add('show');return;}recovering=true;retries++;const resumeAt=Math.max(lastGoodTime,el.currentTime||0);const delay=Math.min(4000,600*retries);showHud('Reconnecting ('+reason+' · '+retries+'/8)…',false);setTimeout(()=>{attachSrc(resumeAt);const onMeta=()=>{el.removeEventListener('loadedmetadata',onMeta);if(resumeAt>0.5&&Number.isFinite(el.duration)&&resumeAt<el.duration){try{el.currentTime=resumeAt;}catch(_){}}tryPlay();recovering=false;};el.addEventListener('loadedmetadata',onMeta);setTimeout(()=>{recovering=false;},3500);},delay);}el.addEventListener('timeupdate',()=>{if(el.currentTime>0){lastGoodTime=el.currentTime;retries=0;clearTimeout(stallTimer);}});el.addEventListener('playing',()=>{clearTimeout(stallTimer);overlay.classList.remove('show');if(retries>0){showHud('Stream recovered cleanly',true);retries=0;}else{hud.classList.remove('show');}});el.addEventListener('waiting',()=>{clearTimeout(stallTimer);stallTimer=setTimeout(()=>recoverStream('buffer stall'),4500);});el.addEventListener('stalled',()=>{clearTimeout(stallTimer);stallTimer=setTimeout(()=>recoverStream('network stall'),3000);});el.addEventListener('error',()=>recoverStream('connection drop'));window.addEventListener('online',()=>recoverStream('Wi-Fi restored'));resumeBtn.addEventListener('click',()=>{retries=0;overlay.classList.remove('show');if(el.error){attachSrc(lastGoodTime);}tryPlay();});document.addEventListener('keydown',(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();if(overlay.classList.contains('show')){resumeBtn.click();}else if(el.paused){tryPlay();}else{el.pause();}}});if(navigator.wakeLock){navigator.wakeLock.request('screen').catch(()=>{});}attachSrc(0);tryPlay();})();</script></body></html>`;
}
