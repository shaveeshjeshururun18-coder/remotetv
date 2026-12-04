# LG TV control from your Windows PC

Controls an **LG 32LM636BPTB (2019, webOS / LG ThinQ AI)** over your home Wi‑Fi, using the
same "Second Screen" API the official LG app and Home Assistant use. Works while the TV and
this PC are on the **same network**.

This folder is self‑contained: it ships its own private Python 3.11 in `runtime\`. Nothing was
installed into your system Python or PATH. To remove it, just delete this folder.

## What's inside

- `lgtv.py` / `lgtv.bat` — command‑line remote + discovery + scripting entry point.
- `remote_gui.py` / `LG-TV-Remote.bat` — a clickable on‑screen desktop remote (power, volume,
  channel, D‑pad, number pad, source picker, app launcher, live status).
- `web_remote.py` / `Web-Remote.bat` + `remote.html` — a **phone/tablet browser remote** served
  over your Wi‑Fi, with live status and a notifications on/off switch.
- `notify.py` / `notify.bat` — send a toast to the TV from scripts, but only if notifications are
  enabled (`notify.bat "Dinner's ready"`).
- `lgtv_lib.py` — the reusable engine (import this from your own scripts).
- `runtime\` — private Python 3.11 + `aiowebostv`.
- `config.json` — remembers your TV address, the pairing key, and the notifications toggle.

## First time: pair once

1. Turn the TV on. Make sure it is on the same Wi‑Fi as this PC.
2. (Optional but recommended) On the TV, enable network wake so it can be reached when in
   standby: **Settings → General → (Devices / Wi-Fi) → "Turn on via Wi‑Fi / Bluetooth"** or
   **Settings → All Settings → Connection → Control Settings → set "Connect to Mobile Devices /
   TV Onning" on**. Exact wording varies by firmware — if a command later says "connection
   refused" while the TV is asleep, this is the toggle to enable.
3. Open the remote:
   - Double‑click **`LG-TV-Remote.bat`**, check the address is `192.168.1.7`, and click **PAIR**; or
   - Run `lgtv.bat pair 192.168.1.7` in a terminal.
4. **Watch the TV** — an "Allow this device to connect?" prompt pops up. Use the TV remote to
   select **Allow** within ~10 seconds. The key is saved, so you only do this once.

If discovery is ever needed again: `lgtv.bat discover` (add `--scan` to sweep the whole subnet).

## Phone / tablet browser remote

1. Double‑click **`Web-Remote.bat`**. A window opens showing two URLs and stays open while the
   server runs (close it to stop).
2. On your phone (same Wi‑Fi), open the printed **`http://<PC‑ip>:8088`** address — e.g.
   `http://192.168.1.9:8088`. That page is a full touch remote: power, volume slider, mute,
   channel dial, D‑pad, source picker, app launcher, and a live "on screen" readout.
3. At the bottom is a **TV notifications** switch (see below).

Notes: keep the `Web-Remote.bat` window open while using it. If your phone can't connect, it's
usually the PC firewall — allow `runtime\python.exe` on Private networks, or the Windows "private"
network profile. You can change the port with the `LGTV_PORT` environment variable.

## Notifications (on/off)

PC → TV toast messages are gated by a single switch so they never pop up unexpectedly:

- Toggle it in the web remote (bottom of the page), or
- From the command line: `notify.bat "Build finished"` — it only reaches the TV when the switch is
  **on** (add `--force` to send anyway).

The setting is stored in `config.json` (`notify_enabled`). Any of your own scripts can post to the
running web server at `POST /api/notify {"text":"..."}` and it will respect the same switch.

## Magic Pointer (mouse control)

This emulates the LG **Magic Remote** air‑mouse: you move the on‑screen cursor and click from your
PC or phone.

- **Web remote:** the "Magic Pointer" card is a trackpad — drag to move the TV cursor, tap to
  click, plus Click / Back / Home and Scroll buttons.
- **Desktop remote:** same "Magic Pointer" trackpad card in `LG-TV-Remote.bat`.
- **Command line:** `lgtv.bat move <dx> <dy>`, `lgtv.bat click`, `lgtv.bat scroll <dx> <dy>`.

The cursor only appears on pointer‑aware screens (Home dashboard, most apps) — not on Live TV,
which uses the D‑pad instead.

## Install / remove apps

- **Install:** `lgtv.bat store` (or the "Open Store" button) launches the LG Content Store — then
  use the Magic Pointer to search and tap **Install**.
- **Remove:** `lgtv.bat manage` (or "Home Dashboard") opens the Home Dashboard — tap **Edit**, then
  **Remove** on an app.
- Note: webOS 4.x does **not** allow silent/remote app‑uninstall over the network (the API returns
  "no such service"), so removal is done in the Home Dashboard UI. `lgtv.bat uninstall <id>` just
  opens the Home Dashboard for you.

## Live TV Screen & Direct Control

You can view the TV's live screen directly on your PC or phone and control it in real time!

- **Web Remote (Main Screen & Fullscreen Theater):**
  - Displays the live TV screen front-and-center right on the main remote tab (`http://localhost:8088`).
  - **Direct Interactive Control:** Tap, drag, or move your mouse directly over the TV image to steer the on-screen Magic Remote cursor! Click or tap to select items.
  - **⛶ Fullscreen / Theater Mode:** Click **⛶ Fullscreen** to expand the TV picture to fill your laptop display with a floating control bar, turning your laptop into a full TV monitor with mouse & keyboard control.
  - **⏱️ Auto-Stream (2.5s):** Automatically streams updated snapshots every 2.5 seconds as you navigate.
  - **📸 Snapshot:** Click to capture the TV screen on demand.
- **Desktop GUI (`LG-TV-Remote.bat`):**
  - Displays the live TV screen preview directly inside the desktop remote window.
  - **⛶ Pop-out Screen Window:** Click **⛶ Pop-out Screen** to open a large, resizable 960x540 window showing the live TV screen.
  - Moving the mouse over the screen image steers the TV cursor; clicking selects; right-clicking goes back; mouse wheel scrolls.
- **Mouse 1:1 Mode:** Capture your PC mouse inside the trackpad for fluid 1:1 desktop pointer navigation.

## Cast Photos, Music & Videos (Phone & PC)

Easily stream your personal media files directly from your phone, tablet, or laptop to the TV:

- **1-Click File Casting:** Tap the dropzone in the **Apps & Cast** tab to select any photo, song, or video.
- **Interruption-Free Playback:** The server streams media using HTTP 206 Range requests, allowing instantaneous seeking, scrubbing, and smooth buffer-free playback on webOS.
- **Fullscreen HTML5 Player:** Distraction-free, centered playback tailored specifically for webOS screens.
- **Direct URL Caster:** Paste any direct media URL or web video link to launch it immediately on the TV.

## Screen Sharing & Mirroring (Miracast / AirPlay)

Mirror your laptop or phone screen wirelessly to the TV:

- **1-Click TV Trigger:** Click **🖥️ Open TV Screen Share** in the **Apps & Cast** tab to immediately prepare the TV for mirroring (`com.webos.app.miracast`).
- **Quick Connection Steps:**
  - **Windows Laptop/PC:** Press <kbd>Win</kbd> + <kbd>K</kbd> &rarr; Click your **LG TV**.
  - **Android Phone/Tablet:** Swipe down Quick Settings &rarr; Tap **Smart View** or **Cast** &rarr; Select your **LG TV**.
  - **iPhone / iPad / Mac:** Open Control Center &rarr; Tap **Screen Mirroring** (AirPlay 2) &rarr; Select your **LG TV**.

## Laptop Keyboard Control

Control your LG TV directly from your laptop keyboard whenever the Web Remote or Desktop GUI is open!

| Laptop Key | TV Action |
|---|---|
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> | Navigate D-pad (Up, Down, Left, Right) |
| <kbd>Enter</kbd> | OK / Select |
| <kbd>Esc</kbd> / <kbd>Backspace</kbd> | Back |
| <kbd>Space</kbd> / <kbd>K</kbd> | Play / Pause toggle |
| <kbd>+</kbd> / <kbd>-</kbd> | Volume Up / Down |
| <kbd>M</kbd> | Mute toggle |
| <kbd>H</kbd> | Home Screen / Dashboard |
| <kbd>S</kbd> | Source / HDMI Input Picker |
| <kbd>I</kbd> | Info banner |
| <kbd>P</kbd> | Power toggle |
| <kbd>PgUp</kbd> / <kbd>PgDn</kbd> or <kbd>]</kbd> / <kbd>[</kbd> | Channel Up / Down |
| <kbd>0</kbd> – <kbd>9</kbd> | Dial channel number |
| <kbd>J</kbd> / <kbd>L</kbd> | Rewind / Fast Forward |
| <kbd>F1</kbd> – <kbd>F4</kbd> | Switch Tabs (Remote, Pointer, Apps, Tools) |

*Note: Keyboard shortcuts are automatically disabled while typing in text input boxes (e.g. search, toast message, URL caster).*

## Using the command line

```
lgtv.bat state            # power / volume / mute / channel / current app
lgtv.bat info             # model, firmware, etc.
lgtv.bat on               lgtv.bat off             # power on (sends WoL) / standby
lgtv.bat wol              # broadcast Wake-on-LAN packet to wake TV from deep sleep
lgtv.bat screen-off       # turn screen off while keeping audio playing
lgtv.bat play  |  pause  |  stop  |  rewind  |  ff # media playback controls
lgtv.bat volup  |  voldown |  vol 25  |  mute
lgtv.bat ch 103           # tune (digit entry)    |  chup  |  chdown
lgtv.bat inputs           lgtv.bat input hdmi1     # list / switch sources
lgtv.bat apps             lgtv.bat app netflix     # list / launch apps
lgtv.bat key HOME         # any remote button (lgtv.bat key --list-keys)
lgtv.bat message "Hello"  # show a toast on the TV
lgtv.bat move 80 40       # Magic Pointer: move cursor   |  lgtv.bat click  |  lgtv.bat scroll 0 5
lgtv.bat raw <uri> <json> # advanced: any webOS request
```

## Scripting / automation (Home Assistant style)

Import the engine from your own `.py`:

```python
import asyncio, sys
sys.path.insert(0, r"<this folder>")
import lgtv_lib as lib

async def main():
    tv = await lib.get_client()          # uses the saved host + key
    await tv.power_on()
    await tv.set_volume(20)
    await tv.button("HOME")
    apps = await tv.get_apps()
    await lib.close_client(tv)

asyncio.run(main())
```

Run it with `runtime\python.exe your_script.py`. For **Home Assistant** specifically, its
built‑in `webostv` / LG integration is `aiowebostv`‑based too: add the TV with its IP
(192.168.1.7) and accept the same Allow prompt.

## Notes & troubleshooting

- **Different TV address?** DHCP may change it. Re‑run `lgtv.bat discover`, or set a static IP /
  DHCP reservation for the TV on your router. Then `lgtv.bat pair <new-ip>` again.
- **"Connection refused" while TV is off** → enable the network‑wake toggle (step 2) or wake it
  with the physical remote first.
- **Firewall** → if Windows Defender Firewall blocks it, allow the `runtime\python.exe` (or
  `pythonw.exe`) on Private networks when prompted.
- **Power off** uses the webOS "turnOffPower" which is standby; "on" wakes it only if
  network‑standby is enabled.
