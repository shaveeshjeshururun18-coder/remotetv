import crypto from 'node:crypto';
import { isFeatureSupportedForBrand } from './tvFeatureCapabilities.ts';

export type MirrorQuality = '480p' | '720p' | '1080p';

export const MAX_MIRROR_FRAME_BYTES = 2 * 1024 * 1024;
export const MAX_MIRROR_VIEWERS = 4;
export const MIRROR_MJPEG_BOUNDARY = 'ssjclickmirrorframe';

export interface MirrorPreset {
  quality: MirrorQuality;
  maxWidth: number;
  maxHeight: number;
  fps: number;
  jpegQuality: number;
}

export interface MirrorSessionSnapshot {
  active: boolean;
  sessionId: string;
  brand: string;
  tvIp: string;
  preset: MirrorPreset;
  viewerUrl: string;
  streamUrl: string;
  frameCount: number;
  viewerCount: number;
  startedAt: number;
  lastFrameAt: number | null;
}

export interface StartMirrorOptions {
  brand: string;
  tvIp: string;
  quality?: string;
  fps?: number;
  origin?: string;
}

interface ActiveMirrorSession {
  sessionId: string;
  token: string;
  brand: string;
  tvIp: string;
  preset: MirrorPreset;
  viewerUrl: string;
  streamUrl: string;
  startedAt: number;
  lastFrameAt: number | null;
  frameCount: number;
  latestFrame: Buffer | null;
  listeners: Set<(frame: Buffer | null) => void>;
}

const HEX_TOKEN_RE = /^[a-f0-9]{16,64}$/i;

export function resolveMirrorPreset(quality?: string, fps?: number): MirrorPreset {
  const q = String(quality || '720p').trim().toLowerCase();
  const safeFps = Number.isFinite(Number(fps))
    ? Math.max(5, Math.min(30, Math.round(Number(fps))))
    : 15;

  if (q === '480p') {
    return { quality: '480p', maxWidth: 854, maxHeight: 480, fps: safeFps, jpegQuality: 0.62 };
  }
  if (q === '1080p') {
    return { quality: '1080p', maxWidth: 1920, maxHeight: 1080, fps: safeFps, jpegQuality: 0.78 };
  }
  return { quality: '720p', maxWidth: 1280, maxHeight: 720, fps: safeFps, jpegQuality: 0.7 };
}

export function isValidJpegFrame(buf: Buffer): boolean {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf.length > MAX_MIRROR_FRAME_BYTES) {
    return false;
  }
  return buf[0] === 0xff && buf[1] === 0xd8;
}

export function timingSafeTokenEqual(provided: string, expected: string): boolean {
  if (!HEX_TOKEN_RE.test(provided) || !HEX_TOKEN_RE.test(expected)) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderMirrorReceiverHtml(
  sessionId: string,
  token: string,
  tvLabel: string
): string {
  const safeId = HEX_TOKEN_RE.test(sessionId) ? sessionId : '';
  const safeToken = HEX_TOKEN_RE.test(token) ? token : '';
  const safeLabel = escapeHtml(tvLabel || 'Smart TV');
  const streamPath = `/api/mirror/stream/${safeId}?token=${safeToken}`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>SSJ Click Screen Mirror · ${safeLabel}</title>
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; display: flex; align-items: center; justify-content: center; font-family: system-ui, -apple-system, sans-serif; color: #e2e8f0; }
    img#mirrorFeed { width: 100vw; height: 100vh; object-fit: contain; background: #000; }
    #hud { position: fixed; top: 16px; right: 20px; padding: 6px 14px; border-radius: 999px; background: rgba(12, 16, 26, 0.78); border: 1px solid rgba(255,255,255,0.16); font-size: 12px; letter-spacing: 0.02em; transition: opacity 0.6s ease; }
  </style>
</head>
<body>
  <img id="mirrorFeed" src="${streamPath}" alt="Live mirrored mobile screen" />
  <div id="hud">Live Mirror · ${safeLabel}</div>
  <script>
    setTimeout(function () { var h = document.getElementById('hud'); if (h) h.style.opacity = '0'; }, 4000);
    var feed = document.getElementById('mirrorFeed');
    feed.onerror = function () {
      setTimeout(function () { feed.src = '${streamPath}&r=' + Date.now(); }, 1500);
    };
  </script>
</body>
</html>`;
}

export class ScreenMirrorManager {
  private current: ActiveMirrorSession | null = null;

  public startSession(
    options: StartMirrorOptions
  ): { ok: true; session: MirrorSessionSnapshot; token: string } | { ok: false; error: string } {
    const brand = String(options.brand || 'lg').trim().toLowerCase();
    if (!isFeatureSupportedForBrand(brand, 'mediaCast')) {
      return {
        ok: false,
        error: `Direct browser screen mirroring is not supported by ${brand.toUpperCase()} TVs.`,
      };
    }

    // Close any prior mirroring session cleanly before starting a new one
    this.stopSession();

    const sessionId = crypto.randomBytes(8).toString('hex');
    const token = crypto.randomBytes(16).toString('hex');
    const preset = resolveMirrorPreset(options.quality, options.fps);
    const cleanOrigin = String(options.origin || '').replace(/\/+$/, '');
    const viewerPath = `/mirror/view/${sessionId}?token=${token}`;
    const streamPath = `/api/mirror/stream/${sessionId}?token=${token}`;

    this.current = {
      sessionId,
      token,
      brand,
      tvIp: String(options.tvIp || '').trim(),
      preset,
      viewerUrl: cleanOrigin ? `${cleanOrigin}${viewerPath}` : viewerPath,
      streamUrl: cleanOrigin ? `${cleanOrigin}${streamPath}` : streamPath,
      startedAt: Date.now(),
      lastFrameAt: null,
      frameCount: 0,
      latestFrame: null,
      listeners: new Set(),
    };

    return {
      ok: true,
      session: this.getSnapshot()!,
      token,
    };
  }

  public getSnapshot(): MirrorSessionSnapshot | null {
    if (!this.current) return null;
    return {
      active: true,
      sessionId: this.current.sessionId,
      brand: this.current.brand,
      tvIp: this.current.tvIp,
      preset: { ...this.current.preset },
      viewerUrl: this.current.viewerUrl,
      streamUrl: this.current.streamUrl,
      frameCount: this.current.frameCount,
      viewerCount: this.current.listeners.size,
      startedAt: this.current.startedAt,
      lastFrameAt: this.current.lastFrameAt,
    };
  }

  public verifyAccess(sessionId: string, token: string): boolean {
    if (!this.current) return false;
    if (this.current.sessionId !== String(sessionId || '').trim()) return false;
    return timingSafeTokenEqual(String(token || '').trim(), this.current.token);
  }

  public ingestFrame(
    sessionId: string,
    token: string,
    jpegBytes: Buffer
  ): { ok: true; frameCount: number; bytes: number } | { ok: false; status: number; error: string } {
    if (!this.current || !this.verifyAccess(sessionId, token)) {
      return { ok: false, status: 403, error: 'Invalid or inactive mirror session token.' };
    }
    if (!isValidJpegFrame(jpegBytes)) {
      return {
        ok: false,
        status: 400,
        error: 'Frame must be a valid JPEG image under 2 MB.',
      };
    }

    this.current.latestFrame = jpegBytes;
    this.current.frameCount += 1;
    this.current.lastFrameAt = Date.now();

    for (const listener of this.current.listeners) {
      try {
        listener(jpegBytes);
      } catch {
        this.current.listeners.delete(listener);
      }
    }

    return { ok: true, frameCount: this.current.frameCount, bytes: jpegBytes.length };
  }

  public getLatestFrame(sessionId: string, token: string): Buffer | null {
    if (!this.current || !this.verifyAccess(sessionId, token)) return null;
    return this.current.latestFrame;
  }

  public subscribeStream(
    sessionId: string,
    token: string,
    listener: (frame: Buffer | null) => void
  ): { ok: true; unsubscribe: () => void; initialFrame: Buffer | null } | { ok: false; status: number; error: string } {
    if (!this.current || !this.verifyAccess(sessionId, token)) {
      return { ok: false, status: 403, error: 'Invalid or inactive mirror session token.' };
    }
    if (this.current.listeners.size >= MAX_MIRROR_VIEWERS) {
      return { ok: false, status: 503, error: 'Maximum mirror viewers reached.' };
    }
    const active = this.current;
    active.listeners.add(listener);
    return {
      ok: true,
      initialFrame: active.latestFrame,
      unsubscribe: () => {
        active.listeners.delete(listener);
      },
    };
  }

  public stopSession(): boolean {
    if (!this.current) return false;
    const prev = this.current;
    this.current = null;
    prev.latestFrame = null;
    for (const listener of prev.listeners) {
      try {
        listener(null);
      } catch {
        // ignore listener close errors
      }
    }
    prev.listeners.clear();
    return true;
  }
}
