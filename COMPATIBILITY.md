# RemoteTV Protocol & Device Compatibility Matrix

RemoteTV distinguishes strictly between:
- **Unit-tested encoder/protocol contract** (verified automatically by `npm test`)
- **Explicitly unsupported** (adapter returns `supported: false` and `status: 'unsupported'` rather than silently faking success)
- **Physical hardware verification status** (requires live-LAN validation on the target TV model & firmware before claiming production compatibility)

> **Important:** The presence of a protocol adapter or UI button does not guarantee every firmware revision accepts every command. Commands below list exact protocol behavior, OS/firmware constraints, and verification level.

## Supported Brand & Protocol Matrix

| Brand / OS | Adapter ID | Transport & Port | Pairing / Auth Flow | Volume (`up`/`down`) | Absolute Volume (`set`) | Mute Toggle | Multi-Digit Channel | Multi-Char Text | Play/Pause | Open URL | Verification Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **LG webOS** (2.0+) | `lg-webos-ssap` | SSAP WS `:3000` / WSS `:3001` (pinned LAN cert) | On-TV Allow prompt (`client-key`) | Supported (`ssap://audio/volumeUp/Down`) | Supported (`ssap://audio/setVolume`) | State-aware `setMute` or pointer `MUTE` button | Supported (`ssap://tv/openChannel`) | Supported (`ime/insertText`) | State-aware `play`/`pause` (pointer fallback if unknown) | Supported (`system.launcher/open`) | Unit-tested + Android/Python LG webOS client; firmware-dependent for `turnOffScreen` & WoL |
| **Samsung Tizen** (2016+) | `samsung-tizen-ws` | WSS `:8002` / WS `:8001` | On-TV Allow prompt + token | Supported (`KEY_VOLUP`/`KEY_VOLDOWN`) | **Unsupported** (returns `unsupported`) | Supported (`KEY_MUTE`) | Supported (`KEY_<digit>...` + `KEY_ENTER` sequence) | Supported (`SendInputString` base64) | State-aware `KEY_PLAY`/`KEY_PAUSE` | Supported (`org.tizen.browser`) | Unit-tested encoder; real-device validation pending per Tizen year |
| **Roku / TCL Roku TV** | `roku-ecp-http` | HTTP POST `:8060` | None on LAN; **Roku OS 14.1+ requires "Control by mobile apps" enabled** (returns HTTP 403 otherwise) | Supported (`VolumeUp`/`VolumeDown`) | **Unsupported** (returns `unsupported`) | Supported (`VolumeMute`) | **Unsupported** (returns `unsupported`) | Supported (sequential `Lit_<char>` per character) | Supported (`Play`) | **Unsupported** (returns `unsupported`) | Unit-tested encoder + live HTTP error/403 tests; physical Roku OS 14.1+ validation pending |
| **Sony Bravia** | `sony-bravia-ip` | HTTP `:80` JSON-RPC + IRCC SOAP | Pre-Shared Key (`X-Auth-PSK`) | Supported (`/sony/audio`) | Supported (`/sony/audio`) | Supported | Supported (IRCC) | Experimental | Supported (IRCC) | Experimental | Unit-tested encoder; requires IP Control enabled on TV |
| **Android TV / Google TV / Fire TV / Mi TV** | `android-adb-tcp` | ADB TCP `:5555` / Remote v2 TLS `:6467` | Developer Options Network Debugging RSA or 6-char Remote v2 PIN | Supported (`keyevent 24/25`) | Experimental | Supported (`keyevent 164`) | Supported (`keyevent` digits) | Supported (`input text`, shell-sanitized) | Supported (`keyevent 85`) | Supported (`am start VIEW`) | Unit-tested encoder; requires ADB Debugging or Remote v2 pairing |
| **Hisense VIDAA** | `hisense-vidaa-mqtt` | Encrypted MQTT `:36669` | 4-digit on-screen PIN | Supported (`KEY_VOLUMEUP/DOWN`) | **Unsupported** | Supported | Experimental | Experimental | Supported | Experimental | Unit-tested encoder; real-device validation pending |
| **Vizio SmartCast** | `vizio-smartcast-rest` | HTTPS REST `:7345` | 4-digit on-screen PIN → `AUTH` token | Supported | Supported (`/audio/volume`) | Supported | Experimental | Experimental | Supported | Experimental | Unit-tested encoder; real-device validation pending |
| **Philips JointSPACE** | `philips-jointspace-rest` | HTTP REST `:1925` | Open LAN / JointSPACE v6 | Supported | Experimental | Supported | Experimental | Experimental | Supported | Experimental | Unit-tested encoder; real-device validation pending |

## Canonical Command Lifecycle Status

Every call to `TvProtocolRegistry.sendCommand(...)` or `POST /api/protocols/dispatch` returns an explicit status:
- `encoded`: Validated and encoded in safe preview/dry-run mode (no live LAN socket attempted).
- `acknowledged`: Transmitted over live LAN and accepted by the TV endpoint (HTTP 2xx / socket ACK).
- `unsupported`: Rejected honestly because the TV protocol does not support the requested operation (e.g. Samsung/Roku `volume:set`, Roku `open_url`, or Roku OS 14.1+ HTTP `403`).
- `timed_out`: Live LAN request exceeded `timeoutMs`.
- `failed`: Invalid target IP (non-RFC1918), network failure, or non-2xx TV error.

## Discovery Honesty (`live_udp` vs `simulated_preview`)

The network scan endpoints (`/api/bridge/scan`, `/api/mdns/discover`) explicitly report `mode: "live_udp"` when real LAN SSDP/mDNS UDP responses are received, and `mode: "simulated_preview"` when zero physical TVs respond on the host network (such as in cloud/sandbox preview containers). The UI preserves this distinction and never counts simulated preview profiles as discovered physical televisions.
