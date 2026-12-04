#!/usr/bin/env python
"""Local web server that turns a phone/tablet browser into an LG TV remote.

Reuses lgtv_lib (aiowebostv). Serves a touch-friendly page and a small JSON API.
Open it from any device on the same Wi-Fi. Includes a notifications toggle that
gates PC -> TV toast messages.

Run:  python web_remote.py     (or Web-Remote.bat)
Env:  LGTV_PORT (default 8088)
"""
from __future__ import annotations

import asyncio
import contextlib
import html
import os
import re
import socket
import time
import urllib.request

from aiohttp import web

import lgtv_lib as lib

HERE = os.path.dirname(os.path.abspath(__file__))
ICON_DIR = os.path.join(HERE, "icon_cache")
MEDIA_DIR = os.path.join(HERE, "media_shared")
os.makedirs(ICON_DIR, exist_ok=True)
os.makedirs(MEDIA_DIR, exist_ok=True)

DEFAULT_SOUND_OUTPUTS = [
    {"id": "tv_speaker", "label": "Internal TV Speaker (20W)"},
    {"id": "tv_speaker_headphone", "label": "TV Speaker + Headphone"},
    {"id": "external_arc", "label": "HDMI 2 (ARC)"},
    {"id": "external_optical", "label": "Optical Out"},
    {"id": "bt_soundbar", "label": "Bluetooth Audio / Soundbar"},
    {"id": "tv_external_speaker", "label": "TV Speaker + Optical"},
    {"id": "headphone", "label": "Wired Headphones"},
    {"id": "lineout", "label": "Audio Line Out"},
]


class TV:
    def __init__(self):
        self.client = None
        self.host = lib.load_cfg().get("host")
        self.mac = ""
        self.app_titles: dict[str, str] = {}
        self.apps_info: dict[str, dict] = {}
        self.sources: list[dict] = []
        self.state: dict = {}
        self.model = ""
        self.webos_version = ""
        self.detecting = False
        self.last_error = ""
        self.last_seen: float | None = None
        self._lock = asyncio.Lock()

    async def ensure(self, *, scan: bool = False, allow_reprompt: bool = False):
        if self.client and self.client.is_connected():
            return self.client
        async with self._lock:
            if self.client and self.client.is_connected():
                return self.client
            self.detecting = True
            try:
                if self.client:
                    await lib.close_client(self.client)
                    self.client = None
                cfg = lib.load_cfg()
                resolved, resolved_mac = await asyncio.to_thread(
                    lib.resolve_live_host, cfg, include_scan=scan
                )
                target_host = resolved or cfg.get("host")
                if not target_host:
                    raise RuntimeError(
                        "No live LG TV detected on Wi-Fi yet. Ensure TV is powered on."
                    )
                self.host = target_host
                if resolved_mac:
                    self.mac = resolved_mac
                self.client = await lib.get_client(
                    target_host,
                    allow_reprompt=allow_reprompt,
                    auto_discover=True,
                )
                self.host = getattr(self.client, "host", None) or lib.load_cfg().get("host") or target_host
                self.mac = (
                    lib.load_cfg().get("macs", {}).get(self.host, "")
                    or lib.get_mac_for_ip(self.host)
                    or self.mac
                )
                try:
                    await self.client.register_state_update_callback(self._on_state)
                except Exception:
                    pass
                await self._refresh_catalog(self.client)
                info = lib.tv_info_dict(self.client)
                system = info.get("system") or {}
                software = info.get("software") or {}
                hello = info.get("hello") or {}
                self.model = (
                    system.get("modelName")
                    or hello.get("device-name")
                    or self.model
                    or "LG webOS TV"
                )
                maj = software.get("major_ver")
                min_v = software.get("minor_ver")
                if maj is not None:
                    self.webos_version = f"webOS {maj}.{min_v}" if min_v is not None else f"webOS {maj}"
                if getattr(self.client, "tv_state", None) is not None:
                    await self._on_state(self.client.tv_state)
                self.last_seen = time.time()
                self.last_error = ""
                return self.client
            except Exception as e:
                self.last_error = str(e)
                raise
            finally:
                self.detecting = False

    async def _refresh_catalog(self, client):
        try:
            self.app_titles.setdefault("com.webos.app.livetv", "Live TV")
            apps_list = await client.get_apps() or []
            for a in apps_list:
                if isinstance(a, dict) and a.get("id"):
                    aid = a["id"]
                    title = a.get("title", aid)
                    icon_url = (
                        a.get("icon")
                        if (a.get("icon") or "").startswith("http")
                        else (a.get("largeIcon") or a.get("icon", ""))
                    )
                    self.app_titles[aid] = title
                    self.apps_info[aid] = {
                        "id": aid,
                        "title": title,
                        "icon": icon_url,
                        "removable": bool(a.get("removable", False)),
                        "systemApp": bool(a.get("systemApp", False)),
                    }
            self.sources = await client.get_inputs() or []
            for s in self.sources:
                if isinstance(s, dict) and s.get("appId") and s.get("label"):
                    self.app_titles.setdefault(s["appId"], s["label"])
        except Exception:
            pass

    async def _on_state(self, st):
        if st is None:
            return
        app_id = getattr(st, "current_app_id", None)
        cfg = lib.load_cfg()
        vol = getattr(st, "volume", None)
        if vol is not None:
            cfg["last_volume"] = vol
            lib.save_cfg(cfg)
        elif "last_volume" in cfg:
            vol = cfg["last_volume"]
        else:
            vol = 20

        ch = getattr(st, "current_channel", None)
        ch_num = ""
        ch_name = ""
        if isinstance(ch, dict) and ch:
            ch_num = str(ch.get("channelNumber") or "")
            ch_name = str(ch.get("channelName") or "")

        is_on = getattr(st, "is_on", True)
        is_screen_on = getattr(st, "is_screen_on", True)
        self.last_seen = time.time()
        self.state = {
            "connected": True,
            "power": "on" if is_on else "off",
            "screen": "on" if is_screen_on else "off",
            "volume": vol,
            "muted": bool(getattr(st, "muted", False)),
            "app_id": app_id,
            "app": self.app_titles.get(app_id, app_id or ""),
            "ch_num": ch_num,
            "ch_name": ch_name,
            "sound": getattr(st, "sound_output", None) or "",
            "model": self.model,
            "webos": self.webos_version,
        }

    def snapshot(self) -> dict:
        s = dict(self.state)
        cfg = lib.load_cfg()
        host = self.host or cfg.get("host") or ""
        if s.get("volume") is None:
            s["volume"] = cfg.get("last_volume", 20)
        s["notify_enabled"] = bool(cfg.get("notify_enabled", False))
        s["host"] = host
        s["mac"] = self.mac or cfg.get("macs", {}).get(host, "")
        s["model"] = s.get("model") or self.model or "LG 32LM636BPTB"
        s["webos"] = s.get("webos") or self.webos_version or "webOS 4.5"
        connected = bool(self.client and self.client.is_connected())
        s["connected"] = connected
        if not connected:
            s["power"] = "off"
            s["screen"] = "off"
        s["detecting"] = self.detecting
        s["last_error"] = self.last_error
        s["last_seen"] = int(self.last_seen) if self.last_seen else None
        port = int(os.environ.get("LGTV_PORT", "8088"))
        s["lan_url"] = f"http://{lan_ip()}:{port}"
        s["has_apk"] = os.path.exists(os.path.join(HERE, "LG-TV-Remote.apk"))
        return s


tv = TV()


# --------------------------------------------------------------------- routes
async def index(_req):
    return web.FileResponse(
        os.path.join(HERE, "remote.html"),
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )


async def manifest(_req):
    return web.json_response({
        "name": "LG TV Remote",
        "short_name": "LG Remote",
        "start_url": "/",
        "display": "standalone",
        "background_color": "#08090d",
        "theme_color": "#08090d",
        "orientation": "portrait",
        "icons": [
            {
                "src": "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='24' fill='%236a4cff'/%3E%3Cpath d='M25 35h50v35H25z' fill='none' stroke='%23fff' stroke-width='6' rx='4'/%3E%3Cpath d='M40 78h20M50 70v8' stroke='%23fff' stroke-width='6' stroke-linecap='round'/%3E%3Ccircle cx='68' cy='42' r='2' fill='%23ff5a5f'/%3E%3C/svg%3E",
                "sizes": "192x192 512x512",
                "type": "image/svg+xml"
            }
        ]
    })


async def state(_req):
    return web.json_response(tv.snapshot())


async def download_apk(_req):
    apk_path = os.path.join(HERE, "LG-TV-Remote.apk")
    if os.path.exists(apk_path):
        return web.FileResponse(apk_path, headers={
            "Content-Disposition": 'attachment; filename="LG-TV-Remote.apk"',
            "Content-Type": "application/vnd.android.package-archive"
        })
    return web.Response(status=404, text="APK not found")


async def app_icon(req):
    app_id = req.match_info.get("app_id", "")
    safe_id = re.sub(r"[^a-zA-Z0-9_.-]", "", app_id)
    cache_path = os.path.join(ICON_DIR, f"{safe_id}.png")
    if os.path.exists(cache_path):
        return web.FileResponse(cache_path)

    # Try fetching from TV
    info = tv.apps_info.get(app_id) or {}
    url = info.get("icon") or ""
    if url and url.startswith("http"):
        try:
            def fetch():
                r = urllib.request.urlopen(url, timeout=3)
                return r.read()
            data = await asyncio.to_thread(fetch)
            with open(cache_path, "wb") as f:
                f.write(data)
            return web.Response(body=data, content_type="image/png")
        except Exception:
            pass

    return web.Response(status=404, text="Icon not found")


async def live_screen(_req):
    """Capture live TV screen and stream image to client."""
    try:
        c = await tv.ensure()
        res = await c.request("tv/executeOneShot", {
            "path": "/tmp/capture.png",
            "method": "DISPLAY",
            "format": "PNG"
        })
        img_url = res.get("imageUri")
        if not img_url:
            return web.Response(status=500, text="No imageUri returned by TV")

        def fetch():
            r = urllib.request.urlopen(img_url, timeout=3)
            return r.read()
        data = await asyncio.to_thread(fetch)
        mime = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
        return web.Response(
            body=data,
            content_type=mime,
            headers={"Cache-Control": "no-store, no-cache, must-revalidate"}
        )
    except Exception as e:
        return web.Response(status=500, text=f"Screen capture failed: {e}")


async def cast_media(req):
    """Receive media uploaded from phone/PC and play it on the TV."""
    try:
        reader = await req.multipart()
        field = await reader.next()
        if not field or not field.filename:
            return web.json_response({"ok": False, "error": "No file uploaded"}, status=400)

        filename = re.sub(r"[^a-zA-Z0-9_.-]", "_", field.filename)
        dest = os.path.join(MEDIA_DIR, filename)
        with open(dest, "wb") as f:
            while True:
                chunk = await field.read_chunk()
                if not chunk:
                    break
                f.write(chunk)

        ip = lan_ip()
        port = int(os.environ.get("LGTV_PORT", "8088"))
        view_url = f"http://{ip}:{port}/media_view/{filename}"

        c = await tv.ensure()
        await c.request("system.launcher/open", {"target": view_url})
        return web.json_response({"ok": True, "url": view_url, "filename": filename})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)


async def media_view(req):
    """Serve a fullscreen, distraction-free HTML5 player for TV."""
    filename = req.match_info.get("filename", "")
    safe_name = re.sub(r"[^a-zA-Z0-9_.-]", "_", filename)
    ext = os.path.splitext(safe_name)[1].lower()

    is_video = ext in (".mp4", ".mkv", ".webm", ".mov", ".avi", ".ts")
    is_audio = ext in (".mp3", ".wav", ".aac", ".flac", ".ogg", ".m4a")
    raw_url = f"/media_raw/{safe_name}"

    if is_video:
        media_html = f"""
        <video autoplay controls playsinline style="width:100vw;height:100vh;object-fit:contain;background:#000;">
          <source src="{raw_url}">
          Your browser does not support video.
        </video>
        """
    elif is_audio:
        escaped_name = html.escape(safe_name)
        media_html = f"""
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;background:#08090d;color:#fff;font-family:sans-serif;">
          <div style="font-size:72px;margin-bottom:20px;">🎵</div>
          <div style="font-size:28px;font-weight:700;margin-bottom:24px;">{escaped_name}</div>
          <audio autoplay controls style="width:80%;max-width:600px;">
            <source src="{raw_url}">
          </audio>
        </div>
        """
    else:
        media_html = f"""
        <div style="display:flex;align-items:center;justify-content:center;width:100vw;height:100vh;background:#000;">
          <img src="{raw_url}" alt="{html.escape(safe_name)}" style="max-width:100vw;max-height:100vh;object-fit:contain;">
        </div>
        """

    full_html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(safe_name)}</title>
<style>
  *{{margin:0;padding:0;box-sizing:border-box;}}
  body{{background:#000;overflow:hidden;width:100vw;height:100vh;}}
</style>
</head>
<body>
{media_html}
</body>
</html>"""
    return web.Response(text=full_html, content_type="text/html")


async def media_raw(req):
    """Stream raw media file with HTTP range support."""
    filename = req.match_info.get("filename", "")
    safe_name = re.sub(r"[^a-zA-Z0-9_.-]", "_", filename)
    file_path = os.path.join(MEDIA_DIR, safe_name)
    if not os.path.exists(file_path):
        return web.Response(status=404, text="File not found")
    return web.FileResponse(file_path)


async def meta(_req):
    try:
        c = await tv.ensure()
        await tv._refresh_catalog(c)
    except Exception as e:
        return web.json_response({
            "ok": False,
            "error": str(e),
            "apps": [],
            "sources": [],
            "sound_outputs": DEFAULT_SOUND_OUTPUTS,
        })
    apps = []
    for aid, info in tv.apps_info.items():
        apps.append({
            "id": aid,
            "title": info.get("title", aid),
            "icon_url": f"/api/icon/{aid}",
            "removable": info.get("removable", False),
            "system": info.get("systemApp", False),
        })
    apps.sort(key=lambda a: a["title"].lower())
    sources = [
        {"id": s.get("id"), "label": s.get("label", s.get("id")), "appId": s.get("appId", "")}
        for s in tv.sources
    ]
    return web.json_response({
        "ok": True,
        "model": tv.model,
        "host": tv.host,
        "mac": tv.mac,
        "apps": apps,
        "sources": sources,
        "sound_outputs": DEFAULT_SOUND_OUTPUTS,
    })


async def discover_tv(req):
    """Trigger immediate live TV discovery on the local Wi-Fi (MAC + SSDP + scan)."""
    try:
        body = await req.json()
    except Exception:
        body = {}
    manual_host = str(body.get("host") or "").strip()
    allow_pair = bool(body.get("pair", False))
    if manual_host:
        lib.set_host(manual_host)
        if tv.client:
            await lib.close_client(tv.client)
            tv.client = None
    try:
        await tv.ensure(scan=True, allow_reprompt=allow_pair)
        return web.json_response({"ok": True, "state": tv.snapshot()})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e), "state": tv.snapshot()})


async def scan_tvs(_req):
    """Scan local Wi-Fi for all reachable LG webOS TVs so user can switch or pair another TV."""
    ips = await asyncio.to_thread(lambda: lib.discover(include_scan=True, verbose=False))
    cfg = lib.load_cfg()
    keys = cfg.get("keys", {})
    if tv.host and tv.host not in ips:
        ips.insert(0, tv.host)
    items = []
    for ip in ips:
        is_active = ip == tv.host
        items.append({
            "ip": ip,
            "paired": bool(keys.get(ip)),
            "active": is_active,
            "name": f"LG {tv.state.get('model') or 'webOS TV'}" if is_active else f"LG webOS TV ({ip})",
            "mac": cfg.get("macs", {}).get(ip, ""),
        })
    return web.json_response({"ok": True, "tvs": items, "active_host": tv.host})


async def action(req):
    d = await req.json()
    a = d.get("action")

    # Wake-on-LAN and Power handling
    if a in ("power_on", "wol"):
        target = tv.host or lib.load_cfg().get("host")
        wol_ok = lib.wake_tv(target)
        try:
            c = await tv.ensure()
            await c.power_on()
        except Exception:
            pass
        return web.json_response({"ok": True, "wol_sent": wol_ok, "state": tv.snapshot()})

    if a == "power_toggle":
        try:
            c = await tv.ensure()
            if c.tv_state.is_on:
                await c.power_off()
                tv.state["power"] = "off"
                return web.json_response({"ok": True, "state": tv.snapshot()})
        except Exception:
            pass
        # TV was off or unreachable: wake via WoL and power on
        lib.wake_tv(tv.host or lib.load_cfg().get("host"))
        try:
            c = await tv.ensure()
            await c.power_on()
        except Exception:
            pass
        return web.json_response({"ok": True, "wol_sent": True, "state": tv.snapshot()})

    try:
        c = await tv.ensure()
        if a == "power_off":
            await c.power_off()
            tv.state["power"] = "off"
        elif a == "vol_up":
            try:
                await c.volume_up()
            except Exception:
                pass
            cfg = lib.load_cfg()
            cur = tv.state.get("volume") if tv.state.get("volume") is not None else cfg.get("last_volume", 20)
            new_v = min(100, cur + 1)
            tv.state["volume"] = new_v
            cfg["last_volume"] = new_v
            lib.save_cfg(cfg)
            return web.json_response({"ok": True, "volume": new_v})
        elif a == "vol_down":
            try:
                await c.volume_down()
            except Exception:
                pass
            cfg = lib.load_cfg()
            cur = tv.state.get("volume") if tv.state.get("volume") is not None else cfg.get("last_volume", 20)
            new_v = max(0, cur - 1)
            tv.state["volume"] = new_v
            cfg["last_volume"] = new_v
            lib.save_cfg(cfg)
            return web.json_response({"ok": True, "volume": new_v})
        elif a == "vol_set":
            val = max(0, min(100, int(d.get("value", 20))))
            try:
                await c.set_volume(val)
            except Exception:
                pass
            tv.state["volume"] = val
            cfg = lib.load_cfg()
            cfg["last_volume"] = val
            lib.save_cfg(cfg)
            return web.json_response({"ok": True, "volume": val})
        elif a == "mute":
            val = bool(d.get("value", True))
            await c.set_mute(val)
            tv.state["muted"] = val
        elif a == "mute_toggle":
            new_m = not bool(getattr(c.tv_state, "muted", tv.state.get("muted", False)))
            await c.set_mute(new_m)
            tv.state["muted"] = new_m
        elif a == "ch_up":
            await c.channel_up()
        elif a == "ch_down":
            await c.channel_down()
        elif a == "ch_dial":
            digits = re.sub(r"[^0-9]", "", str(d.get("number", "")))
            for ch in digits:
                await c.button(ch)
        elif a == "key":
            await c.button(str(d.get("name", "")))
        elif a == "play":
            try:
                await c.play()
            except Exception:
                await c.button("PLAY")
        elif a == "pause":
            try:
                await c.pause()
            except Exception:
                await c.button("PAUSE")
        elif a == "play_pause":
            try:
                await c.button("PLAY")
            except Exception:
                await c.play()
        elif a == "stop":
            try:
                await c.stop()
            except Exception:
                await c.button("STOP")
        elif a == "rewind":
            try:
                await c.rewind()
            except Exception:
                await c.button("REWIND")
        elif a == "fast_forward":
            try:
                await c.fast_forward()
            except Exception:
                await c.button("FASTFORWARD")
        elif a == "screen_off":
            try:
                await c.request("com.webos.service.tvpower/power/turnOffScreen")
                tv.state["screen"] = "off"
            except Exception:
                await c.button("ENERGY_SAVING")
        elif a == "screen_on":
            try:
                await c.request("com.webos.service.tvpower/power/turnOnScreen")
            except Exception:
                await c.button("ENTER")
            tv.state["screen"] = "on"
        elif a == "type_text":
            text = str(d.get("text", ""))
            try:
                await c.request("com.webos.service.ime/insertText", {"text": text, "replace": 0})
            except Exception:
                for ch in text:
                    await c.button(ch)
        elif a == "delete_char":
            count = int(d.get("count", 1))
            try:
                await c.request("com.webos.service.ime/deleteCharacters", {"count": count})
            except Exception:
                await c.button("BACK")
        elif a == "sound_output":
            out = str(d.get("output", ""))
            if out:
                await c.change_sound_output(out)
                tv.state["sound"] = out
        elif a == "input":
            await c.set_input(str(d.get("id", "")))
        elif a == "app":
            aid = str(d.get("id", ""))
            await c.launch_app(aid)
            tv.state["app_id"] = aid
            tv.state["app"] = tv.app_titles.get(aid, aid)
        elif a == "close_app":
            aid = str(d.get("id", ""))
            if aid:
                await c.close_app(aid)
        elif a == "store":
            await c.launch_app("com.webos.app.discovery")
        elif a == "manage":
            await c.launch_app("com.webos.app.homeconnect")
        elif a == "uninstall":
            app_id = str(d.get("id", ""))
            title = str(d.get("title", app_id))
            info = tv.apps_info.get(app_id, {})
            if info and not info.get("removable", True):
                return web.json_response({
                    "ok": False,
                    "error": f"'{title}' is a protected system app and cannot be uninstalled."
                }, status=400)

            # 1. Try developer mode direct uninstall
            uninstalled = False
            try:
                res = await c.request("com.webos.appInstallService/dev/remove", {"id": app_id})
                if res.get("returnValue"):
                    uninstalled = True
            except Exception:
                pass

            if uninstalled:
                tv.apps_info.pop(app_id, None)
                tv.app_titles.pop(app_id, None)
                return web.json_response({
                    "ok": True,
                    "method": "direct",
                    "message": f"'{title}' uninstalled successfully."
                })

            # 2. Retail firmware: Open Home Dashboard on TV so user can confirm deletion
            try:
                await c.launch_app("com.webos.app.homeconnect")
                await c.send_message(f"Uninstall {title}: Tap Edit then Remove")
            except Exception:
                pass
            return web.json_response({
                "ok": True,
                "method": "guided",
                "message": f"Opened Home Dashboard on TV. Tap Edit to confirm removing '{title}'."
            })
        elif a == "screenshare":
            await c.launch_app("com.webos.app.miracast")
        elif a == "open_url":
            target = str(d.get("url", ""))
            if target:
                await c.request("system.launcher/open", {"target": target})
        elif a == "message":
            await c.send_message(str(d.get("text", "")))
        else:
            return web.json_response({"ok": False, "error": "unknown action"}, status=400)
        return web.json_response({"ok": True})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)


async def mouse(req):
    d = await req.json()
    op = d.get("op")
    try:
        c = await tv.ensure()
        if op == "move":
            await c.move(int(d.get("dx", 0)), int(d.get("dy", 0)))
        elif op == "drag":
            await c.move(int(d.get("dx", 0)), int(d.get("dy", 0)), down=int(d.get("down", 1)))
        elif op == "click":
            await c.click()
        elif op == "scroll":
            await c.scroll(int(d.get("dx", 0)), int(d.get("dy", 0)))
        else:
            return web.json_response({"ok": False, "error": "bad op"}, status=400)
        return web.json_response({"ok": True})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)


async def notify(req):
    d = await req.json()
    text = str(d.get("text", ""))
    if not lib.load_cfg().get("notify_enabled", False):
        return web.json_response({"ok": True, "skipped": True, "reason": "notifications disabled"})
    try:
        c = await tv.ensure()
        await c.send_message(text)
        return web.json_response({"ok": True})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)}, status=500)


async def notify_setting(req):
    d = await req.json()
    cfg = lib.load_cfg()
    cfg["notify_enabled"] = bool(d.get("enabled"))
    lib.save_cfg(cfg)
    return web.json_response({"ok": True, "notify_enabled": cfg["notify_enabled"]})


async def _tv_watcher(app):
    attempt = 0
    while True:
        try:
            if not (tv.client and tv.client.is_connected()):
                # Full /24 subnet sweep every ~60s (attempt % 12 == 0); fast ARP/SSDP every 5s
                await tv.ensure(scan=(attempt % 12 == 0), allow_reprompt=False)
                print("live TV synced:", tv.model, tv.host)
                attempt = 0
            elif getattr(tv.client, "tv_state", None) is not None:
                await tv._on_state(tv.client.tv_state)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            attempt += 1
            if attempt == 1:
                print("TV auto-detect waiting:", e)
        await asyncio.sleep(5)


async def _warmup(app):
    try:
        await tv.ensure(scan=False, allow_reprompt=False)
        print("connected to TV", tv.host, tv.model)
    except Exception as e:
        print("warmup connect failed (watcher will keep detecting):", e)
    app["tv_watcher"] = asyncio.create_task(_tv_watcher(app))


async def _shutdown(app):
    task = app.get("tv_watcher")
    if task:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
    if tv.client:
        await lib.close_client(tv.client)


def lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except OSError:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


@web.middleware
async def cors_middleware(request: web.Request, handler):
    if request.method == "OPTIONS":
        resp = web.Response(status=204)
    else:
        resp = await handler(request)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


def build_app() -> web.Application:
    app = web.Application(
        client_max_size=1024 * 1024 * 500,  # up to 500MB media upload
        middlewares=[cors_middleware],
    )
    app.router.add_get("/", index)
    app.router.add_get("/manifest.json", manifest)
    app.router.add_get("/apk", download_apk)
    app.router.add_get("/LG-TV-Remote.apk", download_apk)
    app.router.add_get("/api/state", state)
    app.router.add_get("/api/meta", meta)
    app.router.add_get("/api/tvs", scan_tvs)
    app.router.add_post("/api/discover", discover_tv)
    app.router.add_get("/api/icon/{app_id}", app_icon)
    app.router.add_get("/api/screen", live_screen)
    app.router.add_post("/api/cast", cast_media)
    app.router.add_get("/media_view/{filename}", media_view)
    app.router.add_get("/media_raw/{filename}", media_raw)
    app.router.add_post("/api/action", action)
    app.router.add_post("/api/mouse", mouse)
    app.router.add_post("/api/notify", notify)
    app.router.add_post("/api/notify_setting", notify_setting)
    app.on_startup.append(_warmup)
    app.on_cleanup.append(_shutdown)
    return app


def main():
    port = int(os.environ.get("LGTV_PORT", "8088"))
    ip = lan_ip()
    print("LG TV web remote")
    print(f"  This PC    : http://localhost:{port}")
    print(f"  Your phone : http://{ip}:{port}   (same Wi-Fi, keep this window open)")
    web.run_app(build_app(), host="0.0.0.0", port=port, print=None)


if __name__ == "__main__":
    main()
