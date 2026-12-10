# RemoteTV (SSJ Click)

RemoteTV is a multi-platform Smart TV remote suite consisting of:
1. **Node.js / TypeScript Control Server (`server.ts`, `src/`)** — Express API, multi-brand protocol adapter registry, LAN discovery (`SSDP`/`mDNS`), resumable media casting, and screen mirroring.
2. **Web Remote UI (`remote.html`)** — Responsive light/dark web remote with D-pad, Magic Pointer trackpad, media casting, voice commands, and multi-room controls.
3. **Android App (`android-app/`)** — Kotlin + Jetpack Compose Material 3 native LG webOS LAN discovery (`TvDiscoveryScreen`), hardened `WebViewAssetLoader` remote UI, pinned local-LAN TLS support for LG `wss://:3001`, IR blaster, and home-screen widget.
4. **Windows / Python LG webOS Utilities (`lgtv.py`, `remote_gui.py`, `web_remote.py`, `*.bat`)** — Standalone Python desktop remote and CLI helpers for LG webOS TVs.

> **Compatibility & Experimental Status:** See [COMPATIBILITY.md](./COMPATIBILITY.md) for the exact brand/firmware support matrix, protocol limitations, and which capabilities are unit-tested vs pending physical hardware validation.

---

## Security & Access Control Model

- **Authenticated Control API:** Every `/api/*` state, command, pairing, multi-room, voice, and media upload/delete route requires a valid Bearer token (`Authorization: Bearer <token>` or `X-RemoteTV-Token`). Unauthenticated requests return `401 Unauthorized`.
  - The served Web UI bootstraps an in-memory ephemeral session token via same-origin `GET /api/auth/session` (never persisted to `localStorage`/`sessionStorage`).
  - External automation clients can configure a static token via `REMOTETV_ACCESS_TOKEN` in `.env` (minimum 8 characters).
- **Strict CORS & Headers:** Wildcard CORS (`*`) is disabled on `/api/*`. Only the active UI origin, localhost, the Android `WebViewAssetLoader` origin (`https://appassets.androidplatform.net`), and origins explicitly listed in `REMOTETV_ALLOWED_ORIGINS` are permitted.
- **Loopback-by-Default Binding:** Local runs bind to `127.0.0.1` by default. Set `REMOTETV_ALLOW_LAN=1` (or `HOST=0.0.0.0`) when intentionally exposing the server to phones or TVs on a trusted home Wi-Fi LAN.
- **Bounded Media Upload Quotas:** Chunked uploads enforce per-file size caps (`250 MiB` default), total library + active session disk quotas (`1 GiB` default), max concurrent sessions (`3`), and automatic 15-minute expiration of abandoned chunk folders before allocating storage.
- **Android WebView & TLS Trust Boundaries:**
  - `MainActivity.kt` serves local UI assets exclusively via `WebViewAssetLoader` (`https://appassets.androidplatform.net/assets/remote.html`) with file/content/universal file URL access and mixed content disabled. External links open in the system browser so untrusted pages cannot invoke the `Android` JavaScript bridge.
  - `LGTVClient.kt` uses standard platform TLS verification for general/PC HTTP(S) traffic and narrowly scoped RFC1918 LAN SHA-256 certificate pinning (with explicit user approval dialog) for self-signed LG webOS `wss://:3001` endpoints.
- **No Raw Secrets in Responses/Logs:** Pairing keys (`client_key`), PSKs, and PINs are redacted from API responses and bridge logs.

---

## Quick Start

### 1. Node.js / TypeScript Web Server & UI

```bash
npm install
cp .env.example .env
# Optional: set REMOTETV_ALLOW_LAN=1 for trusted home Wi-Fi access
npm run dev
```

Open `http://127.0.0.1:3000` (or your LAN IP if `REMOTETV_ALLOW_LAN=1`).

### 2. Running Tests & Type Checks

```bash
# TypeScript typecheck
npm run lint

# Run ALL TypeScript unit tests (protocol adapters, security, upload quotas, discovery, state, Firestore rules)
npm test
```

### 3. Android App (`android-app/`)

Open `android-app/` in Android Studio (JDK 17, Android SDK 36) or run from CLI:

```bash
cd android-app
./gradlew testDebugUnitTest
./gradlew assembleDebug
```

### 4. Windows / Python LG webOS Scripts (Bootstrap Note)

> **Important Packaging Note:** The `runtime/` directory is intentionally `.gitignore`d and is **not** shipped in the Git repository.

To run the optional Python desktop/CLI scripts (`lgtv.py`, `remote_gui.py`, `web_remote.py`), install Python 3.11+ locally and create a virtual environment:

```powershell
py -3.11 -m venv runtime
.\runtime\Scripts\python.exe -m pip install --upgrade pip websockets pillow
.\runtime\Scripts\python.exe lgtv.py --help
```

Set `LGTV_HOST=<your-tv-ip>` or configure the TV IP inside the GUI settings.

---

## Troubleshooting

- **401 Unauthorized on curl/API script:** Pass `-H "Authorization: Bearer $REMOTETV_ACCESS_TOKEN"` after setting `REMOTETV_ACCESS_TOKEN` in `.env`.
- **Roku HTTP 403 Forbidden (Roku OS 14.1+):** On your Roku device, go to *Settings → System → Advanced system settings → Control by mobile apps* and enable local network access.
- **LG webOS Port 3001 TLS prompt on Android:** Inspect the displayed SHA-256 fingerprint for your local TV IP and tap **Trust & Pin TV** to pin that specific TV certificate.
- **Simulated Preview vs Live LAN Discovery:** When no physical TVs reply to UDP SSDP/mDNS on the host network (for example, in cloud preview environments), RemoteTV explicitly labels results as `Simulated preview` rather than counting them as discovered physical TVs.
