#!/usr/bin/env python
"""Interactive graphical remote for an LG webOS TV.

Live, self-updating UI (power / volume / mute / current app / channel) driven by
the aiowebostv state subscription. Rounded flat "smart remote" styling, a
draggable volume bar, source picker and a full app launcher.
"""
from __future__ import annotations

import asyncio
import io
import os
import queue
import threading
import tkinter as tk
from tkinter import ttk
import urllib.request
from PIL import Image, ImageTk

import lgtv_lib as lib

# ------------------------------------------------------------------ palette
BG       = "#FFFFEB"   # cream window
PANEL    = "#FFFFFF"   # cards
PANEL2   = "#F8F7F2"   # raised / tiles
INK      = "#1A1A1A"   # text
MUTED    = "#6b6b60"
ACCENT   = "#034F46"   # forest
ACCENT2  = "#066B5F"
GREEN    = "#0C8A7B"
LIME     = "#A3E635"
RED      = "#FF7A59"   # coral (power)
ORANGE   = "#FFD966"   # yellow (connecting)
SCREEN_ON  = "#034F46"
SCREEN_OFF = "#E9E7DA"
SCREEN_INK = "#FFFFEB"
SCREEN_SUB = "#BFE6D8"

TITLE_FONT = ("Segoe UI Semibold", 16)
SMALL_FONT = ("Segoe UI", 9)
BIG_FONT   = ("Segoe UI Semibold", 22)


class RoundBtn(tk.Canvas):
    """A flat rounded button with hover/press states."""
    def __init__(self, parent, text, command, w=90, h=46, fill=PANEL2, fg=INK,
                 font=("Segoe UI", 11), radius=12, accent=None):
        super().__init__(parent, width=w, height=h, bg=parent["bg"],
                         highlightthickness=0, bd=0)
        self.command = command
        self.w, self.h, self.r = w, h, radius
        self.fill, self.fg, self.font = fill, fg, font
        self.base_fill = fill
        self.accent = accent or self._lighten(fill)
        self.text = text
        self._pressed = False
        self._round(self.base_fill)
        self.bind("<Enter>", lambda e: self._round(self.accent))
        self.bind("<Leave>", lambda e: self._round(self.base_fill))
        self.bind("<ButtonPress-1>", self._press)
        self.bind("<ButtonRelease-1>", self._release)

    @staticmethod
    def _lighten(hexcol, amt=22):
        try:
            h = hexcol.lstrip("#")
            r, g, b = (int(h[i:i+2], 16) for i in (0, 2, 4))
            r, g, b = (min(255, c + amt) for c in (r, g, b))
            return f"#{r:02x}{g:02x}{b:02x}"
        except Exception:
            return PANEL2

    def set_fill(self, fill):
        self.base_fill = fill
        if not self._pressed:
            self._round(fill)

    def configure_text(self, text, fg=None):
        self.text = text
        if fg:
            self.fg = fg
        self._round(self.accent if self._pressed else self.base_fill)

    def _round(self, color):
        self.delete("all")
        w, h, r = self.w, self.h, self.r
        self._rr(0, 0, w, h, r, color)
        self.create_text(w / 2, h / 2, text=self.text, fill=self.fg, font=self.font)

    def _rr(self, x1, y1, x2, y2, r, color):
        pts = [x1+r,y1, x2-r,y1, x2,y1, x2,y1+r, x2,y2-r, x2,y2, x2-r,y2, x1+r,y2,
               x1,y2, x1,y2-r, x1,y1+r, x1,y1]
        self.create_polygon(pts, smooth=True, fill=color, outline="")

    def _press(self, e):
        self._pressed = True
        self._round(self.accent)

    def _release(self, e):
        self._pressed = False
        self._round(self.base_fill)
        if 0 <= e.x <= self.w and 0 <= e.y <= self.h and self.command:
            self.command()


class RemoteApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.client = None
        self.host = None
        self.app_titles = {}
        self.apps_info = {}
        self._icon_images = {}
        self.sources = []
        self._dragging_vol = False
        self._last = {}
        self.state_q: "queue.Queue[dict]" = queue.Queue()
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._loop.run_forever, daemon=True).start()

        root.title("LG TV Remote")
        root.configure(bg=BG)
        root.resizable(False, False)
        self._style()
        self._build()
        root.update_idletasks()
        w = max(812, root.winfo_reqwidth())
        h = max(700, root.winfo_reqheight())
        root.geometry(f"{w}x{h}")
        self.root.bind("<Key>", self._on_key)
        self.root.after(120, self._poll)
        self._autoconnect()

    # ------------------------------------------------------------------ style
    def _style(self):
        s = ttk.Style(self.root)
        try:
            s.theme_use("clam")
        except tk.TclError:
            pass
        s.configure("Vol.Horizontal.TScale", background=PANEL, troughcolor=PANEL2,
                    sliderthickness=20, sliderrelief="flat", borderwidth=0)
        s.configure("Vol.Horizontal.TScale.trough", background=PANEL2, relief="flat")
        s.configure("Vol.Horizontal.TScale.slider", background=ACCENT, relief="flat")
        s.configure("TCombobox", fieldbackground=PANEL2, background=PANEL2,
                    foreground=INK, arrowcolor=INK, borderwidth=0)

    # ------------------------------------------------------------------ build
    def _build(self):
        outer = tk.Frame(self.root, bg=BG)
        outer.pack(fill="both", expand=True, padx=10, pady=8)

        hdr = tk.Frame(outer, bg=BG); hdr.pack(fill="x")
        self.dot = tk.Canvas(hdr, width=16, height=16, bg=BG, highlightthickness=0)
        self.dot.pack(side="left", padx=(2, 8)); self._dot_color(MUTED)
        tk.Label(hdr, text="LG TV Remote", font=TITLE_FONT, bg=BG, fg=INK).pack(side="left")
        self.model_lbl = tk.Label(hdr, text="", font=SMALL_FONT, bg=BG, fg=MUTED)
        self.model_lbl.pack(side="left", padx=10, pady=(6, 0))
        self.conn_lbl = tk.Label(hdr, text="not connected", font=SMALL_FONT, bg=BG, fg=MUTED)
        self.conn_lbl.pack(side="right")

        body = tk.Frame(outer, bg=BG); body.pack(fill="both", expand=True, pady=(6, 0))
        left = tk.Frame(body, bg=BG); left.pack(side="left", fill="y")
        right = tk.Frame(body, bg=BG); right.pack(side="left", fill="both", expand=True, padx=(14, 0))

        self._build_screen(right)
        self._build_volume(right)
        self._build_pointer(right)
        self._build_transport(right)
        self._build_apps(right)
        self._build_dpad(left)

    def _card(self, parent, title):
        c = tk.Frame(parent, bg=PANEL, highlightbackground=PANEL2, highlightthickness=1)
        c.pack(fill="x", pady=6)
        tk.Label(c, text=title, font=SMALL_FONT, bg=PANEL, fg=MUTED, anchor="w").pack(
            anchor="w", padx=12, pady=(8, 0))
        inner = tk.Frame(c, bg=PANEL); inner.pack(fill="x", padx=12, pady=(2, 10))
        return inner

    def _build_screen(self, parent):
        inner = self._card(parent, "LIVE TV SCREEN & ON SCREEN")
        self.screen = tk.Canvas(inner, width=330, height=186, bg="#0d0f14", highlightthickness=0)
        self.screen.pack(fill="x")
        self._scr_id = self.screen.create_text(165, 80, text="—", fill=MUTED,
                                               font=("Segoe UI Semibold", 15))
        self._scr_sub = self.screen.create_text(165, 116, text="Standby / Tap Power", fill=MUTED, font=SMALL_FONT)

        # Mouse steering directly on TV screen
        self.screen.bind("<Motion>", self._pad_move)
        self.screen.bind("<Button-1>", self._pad_down)
        self.screen.bind("<ButtonRelease-1>", self._pad_up)
        self.screen.bind("<Button-3>", lambda e: self.cmd(lambda c: c.button("BACK")))

        # Controls under screen
        s_row = tk.Frame(inner, bg=PANEL)
        s_row.pack(fill="x", pady=(6, 0))
        RoundBtn(s_row, "📸 Snapshot", self.refresh_screen, w=96, h=34).pack(side="left")
        self.auto_btn = RoundBtn(s_row, "⏱️ Auto", self.toggle_screen_auto, w=84, h=34)
        self.auto_btn.pack(side="left", padx=5)
        RoundBtn(s_row, "⛶ Pop-out Screen", self.open_screen_window, w=130, h=34, fill=ACCENT, fg=SCREEN_INK).pack(side="left", padx=5)

    def _build_volume(self, parent):
        inner = self._card(parent, "VOLUME")
        self.vol_val = tk.Label(inner, text="--", font=BIG_FONT, bg=PANEL, fg=INK, width=3)
        self.vol_val.pack(side="left")
        self._vol_var = tk.IntVar(value=0)
        self.vol_bar = ttk.Scale(inner, from_=0, to=100, orient="horizontal",
                                 style="Vol.Horizontal.TScale", variable=self._vol_var,
                                 command=self._vol_drag)
        self.vol_bar.pack(side="left", fill="x", expand=True, padx=(6, 8))
        self.vol_bar.bind("<Button-1>", lambda e: setattr(self, "_dragging_vol", True))
        self.vol_bar.bind("<ButtonRelease-1>", self._vol_release)
        self.mute_btn = RoundBtn(inner, "Mute", self.toggle_mute, w=66, h=40)
        self.mute_btn.pack(side="left")

    def _build_pointer(self, parent):
        inner = self._card(parent, "MAGIC POINTER")
        self.pad = tk.Canvas(inner, width=330, height=150, bg="#0c0e13", highlightthickness=0)
        self.pad.pack(fill="x")
        self._cur = self.pad.create_oval(160, 70, 174, 84, fill=ACCENT, outline="")
        self.pad.bind("<Motion>", self._pad_move)
        self.pad.bind("<Button-1>", self._pad_down)
        self.pad.bind("<ButtonRelease-1>", self._pad_up)
        self._pad_last = None
        self._pad_down_pos = None
        self._pad_moved = 0
        self._pad_pend = [0, 0]
        row = tk.Frame(inner, bg=PANEL); row.pack(fill="x", pady=(8, 0))
        RoundBtn(row, "Click", lambda: self.cmd(lambda c: c.click()), w=64, h=38,
                 fill=ACCENT, fg=SCREEN_INK).pack(side="left")
        RoundBtn(row, "Back", lambda: self.cmd(lambda c: c.button("BACK")), w=64, h=38).pack(side="left", padx=5)
        RoundBtn(row, "Home", lambda: self.cmd(lambda c: c.button("HOME")), w=64, h=38).pack(side="left")
        RoundBtn(row, "Scroll ▲", lambda: self.cmd(lambda c: c.scroll(0, 5)), w=78, h=38).pack(side="left", padx=(10, 0))
        RoundBtn(row, "Scroll ▼", lambda: self.cmd(lambda c: c.scroll(0, -5)), w=78, h=38).pack(side="left", padx=5)
        self.root.after(40, self._pad_flush)

    def _pad_move(self, e):
        if self._pad_last:
            dx = e.x - self._pad_last[0]
            dy = e.y - self._pad_last[1]
            self._pad_pend[0] += dx * 1.0
            self._pad_pend[1] += dy * 1.0
            self._pad_moved += abs(dx) + abs(dy)
        self._pad_last = (e.x, e.y)
        x = max(6, min(324, e.x)); y = max(6, min(144, e.y))
        self.pad.coords(self._cur, x - 7, y - 7, x + 7, y + 7)

    def _pad_down(self, e):
        self._pad_down_pos = (e.x, e.y); self._pad_moved = 0; self._pad_last = (e.x, e.y)

    def _pad_up(self, e):
        if self._pad_down_pos and self._pad_moved < 8:
            self.cmd(lambda c: c.click())
        self._pad_down_pos = None; self._pad_last = None

    def _pad_flush(self):
        dx, dy = int(self._pad_pend[0]), int(self._pad_pend[1])
        if dx or dy:
            self._pad_pend = [0, 0]
            self.cmd(lambda c: c.move(dx, dy))
        self.root.after(40, self._pad_flush)

    def _build_transport(self, parent):
        inner = self._card(parent, "CONTROLS & PLAYBACK")
        r_media = tk.Frame(inner, bg=PANEL); r_media.pack(fill="x", pady=(2, 6))
        r1 = tk.Frame(inner, bg=PANEL); r1.pack(fill="x", pady=3)
        r2 = tk.Frame(inner, bg=PANEL); r2.pack(fill="x", pady=3)
        r3 = tk.Frame(inner, bg=PANEL); r3.pack(fill="x", pady=3)

        # Media playback row
        RoundBtn(r_media, "⏪", lambda: self.cmd(lambda c: c.rewind()), w=56, h=38).pack(side="left", padx=2)
        RoundBtn(r_media, "▶", lambda: self.cmd(lambda c: c.play()), w=58, h=38, fill=ACCENT, fg=SCREEN_INK).pack(side="left", padx=2)
        RoundBtn(r_media, "⏸", lambda: self.cmd(lambda c: c.pause()), w=58, h=38).pack(side="left", padx=2)
        RoundBtn(r_media, "⏩", lambda: self.cmd(lambda c: c.fast_forward()), w=56, h=38).pack(side="left", padx=2)
        RoundBtn(r_media, "⏹", lambda: self.cmd(lambda c: c.stop()), w=56, h=38).pack(side="left", padx=2)

        RoundBtn(r1, "Vol −", lambda: self.cmd(lambda c: c.volume_down()), w=72).grid(row=0, column=0, padx=3)
        RoundBtn(r1, "Vol +", lambda: self.cmd(lambda c: c.volume_up()), w=72).grid(row=0, column=1, padx=3)
        RoundBtn(r1, "Ch −", lambda: self.cmd(lambda c: c.channel_down()), w=72).grid(row=0, column=2, padx=3)
        RoundBtn(r1, "Ch +", lambda: self.cmd(lambda c: c.channel_up()), w=72).grid(row=0, column=3, padx=3)
        RoundBtn(r2, "Info", lambda: self.cmd(lambda c: c.button("INFO")), w=72).grid(row=0, column=0, padx=3)
        RoundBtn(r2, "Guide", lambda: self.cmd(lambda c: c.button("PROGRAM")), w=72).grid(row=0, column=1, padx=3)
        RoundBtn(r2, "Menu", lambda: self.cmd(lambda c: c.button("MENU")), w=72).grid(row=0, column=2, padx=3)
        RoundBtn(r2, "Screen Off", self.screen_off, w=72).grid(row=0, column=3, padx=3)
        RoundBtn(r3, "Apps…", self.open_app_launcher, w=104, fill=ACCENT, fg=SCREEN_INK).grid(row=0, column=0, columnspan=2, padx=3)
        self.src_box = ttk.Combobox(r3, values=[], width=15, state="readonly")
        self.src_box.grid(row=0, column=2, columnspan=2, sticky="ew", padx=3)
        self.src_box.bind("<<ComboboxSelected>>", self._pick_source)

    def _build_apps(self, parent):
        inner = self._card(parent, "INSTALL / REMOVE")
        row = tk.Frame(inner, bg=PANEL); row.pack(fill="x")
        RoundBtn(row, "Open Store", lambda: self.cmd(lambda c: c.launch_app("com.webos.app.discovery")),
                 w=120, h=40, fill=ACCENT, fg=SCREEN_INK).pack(side="left")
        RoundBtn(row, "Home Dashboard", lambda: self.cmd(lambda c: c.launch_app("com.webos.app.homeconnect")),
                 w=140, h=40).pack(side="left", padx=8)
        tk.Label(inner, text="Install via the Store; remove via Home Dashboard (edit) or the Apps list.",
                 bg=PANEL, fg=MUTED, font=SMALL_FONT, anchor="w", wraplength=360).pack(anchor="w", pady=(6, 0))

    def _build_dpad(self, parent):
        inner = self._card(parent, "D-PAD")
        g = tk.Frame(inner, bg=PANEL); g.pack()
        R = lambda t, cb, w=64, h=52, **k: RoundBtn(g, t, cb, w=w, h=h, **k)
        R("^", lambda: self.cmd(lambda c: c.button("UP"))).grid(row=0, column=1, padx=3, pady=3)
        R("<", lambda: self.cmd(lambda c: c.button("LEFT"))).grid(row=1, column=0, padx=3, pady=3)
        R("OK", lambda: self.cmd(lambda c: c.button("ENTER"))).grid(row=1, column=1, padx=3, pady=3)
        R(">", lambda: self.cmd(lambda c: c.button("RIGHT"))).grid(row=1, column=2, padx=3, pady=3)
        R("v", lambda: self.cmd(lambda c: c.button("DOWN"))).grid(row=2, column=1, padx=3, pady=3)
        R("HOME", lambda: self.cmd(lambda c: c.button("HOME")), w=64, h=40).grid(row=3, column=0, padx=3, pady=(8, 2))
        R("BACK", lambda: self.cmd(lambda c: c.button("BACK")), w=64, h=40).grid(row=3, column=1, padx=3, pady=(8, 2))
        self.power_btn = R("POWER", self.toggle_power, w=64, h=40, fill=RED)
        self.power_btn.grid(row=3, column=2, padx=3, pady=(8, 2))

        crow = tk.Frame(inner, bg=PANEL); crow.pack(fill="x", pady=(10, 0))
        RoundBtn(crow, "Reconnect", lambda: self.connect(), w=96, h=36).pack(side="left")
        RoundBtn(crow, "Pair", self.pair, w=58, h=36, fill="#2f6f4f").pack(side="left", padx=(6, 0))
        RoundBtn(crow, "Msg", self.send_prompt_msg, w=52, h=36).pack(side="left", padx=(6, 0))

    # ------------------------------------------------------------------ helpers
    def _dot_color(self, color):
        self.dot.delete("all")
        self.dot.create_oval(3, 3, 13, 13, fill=color, outline="")

    def _run(self, coro):
        return asyncio.run_coroutine_threadsafe(coro, self._loop)

    def cmd(self, fn):
        async def job():
            try:
                if self.client is None or not self.client.is_connected():
                    raise RuntimeError("not connected — click Reconnect/Pair")
                await fn(self.client)
            except Exception as e:
                self.state_q.put({"_err": str(e)})
        self._run(job())

    def _on_key(self, event):
        widget = self.root.focus_get()
        if isinstance(widget, (tk.Entry, ttk.Entry)):
            return

        k = event.keysym
        char = event.char.lower() if event.char else ""

        if k in ("Up", "KP_Up"):
            self.cmd(lambda c: c.button("UP"))
            self.state_q.put({"_toast": "▲ Up"})
        elif k in ("Down", "KP_Down"):
            self.cmd(lambda c: c.button("DOWN"))
            self.state_q.put({"_toast": "▼ Down"})
        elif k in ("Left", "KP_Left"):
            self.cmd(lambda c: c.button("LEFT"))
            self.state_q.put({"_toast": "◀ Left"})
        elif k in ("Right", "KP_Right"):
            self.cmd(lambda c: c.button("RIGHT"))
            self.state_q.put({"_toast": "▶ Right"})
        elif k in ("Return", "KP_Enter"):
            self.cmd(lambda c: c.button("ENTER"))
            self.state_q.put({"_toast": "OK"})
        elif k in ("BackSpace", "Escape"):
            self.cmd(lambda c: c.button("BACK"))
            self.state_q.put({"_toast": "↩ Back"})
        elif k in ("Home",) or char == "h":
            self.cmd(lambda c: c.button("HOME"))
            self.state_q.put({"_toast": "🏠 Home"})
        elif k in ("space",) or char == "k":
            self.cmd(lambda c: c.play())
            self.state_q.put({"_toast": "⏯ Play/Pause"})
        elif k in ("plus", "equal", "KP_Add"):
            self.cmd(lambda c: c.volume_up())
            self.state_q.put({"_toast": "🔊 Vol +"})
        elif k in ("minus", "underscore", "KP_Subtract"):
            self.cmd(lambda c: c.volume_down())
            self.state_q.put({"_toast": "🔉 Vol −"})
        elif char == "m":
            self.toggle_mute()
            self.state_q.put({"_toast": "🔇 Mute"})
        elif k in ("Prior", "bracketright"):
            self.cmd(lambda c: c.channel_up())
            self.state_q.put({"_toast": "▲ CH +"})
        elif k in ("Next", "bracketleft"):
            self.cmd(lambda c: c.channel_down())
            self.state_q.put({"_toast": "▼ CH −"})
        elif char in "0123456789":
            self.cmd(lambda c, d=char: c.button(d))
            self.state_q.put({"_toast": f"Key {char}"})
        elif char == "s":
            self.cmd(lambda c: c.button("SIGNAL"))
            self.state_q.put({"_toast": "📺 Source"})
        elif char == "i":
            self.cmd(lambda c: c.button("INFO"))
            self.state_q.put({"_toast": "ℹ Info"})
        elif char == "p":
            self.toggle_power()

    def _vol_drag(self, val):
        if not self._dragging_vol:
            self.vol_val.configure(text=f"{int(float(val))}")

    def _vol_release(self, _e):
        v = int(float(self.vol_bar.get()))
        self._dragging_vol = False
        self.vol_val.configure(text=str(v))
        self.cmd(lambda c: c.set_volume(v))

    def toggle_mute(self):
        cur = bool(self._last.get("muted"))
        self.cmd(lambda c: c.set_mute(not cur))

    def toggle_power(self):
        async def job():
            try:
                if self.client and self.client.is_connected() and self.client.tv_state.is_on:
                    await self.client.power_off()
                else:
                    lib.wake_tv(self.host)
                    if self.client and self.client.is_connected():
                        await self.client.power_on()
                    else:
                        self.connect()
            except Exception as e:
                self.state_q.put({"_err": str(e)})
        self._run(job())

    def screen_off(self):
        async def job():
            try:
                await self.client.request("com.webos.service.tvpower/power/turnOffScreen")
            except Exception:
                await self.client.button("ENERGY_SAVING")
        self.cmd(lambda c: job())

    def _pick_source(self, _e=None):
        sel = self.src_box.get()
        dev = next((d for d in self.sources
                    if f"{d.get('label','')} — {d.get('id','')}" == sel or str(d.get("id", "")) == sel),
                   None)
        if dev:
            self.cmd(lambda c: c.set_input(dev["id"]))

    def send_prompt_msg(self):
        t = _ask_text(self.root, "Send message to TV", "Toast text:")
        if t:
            self.cmd(lambda c: c.send_message(t))

    # ------------------------------------------------------------------ connect
    def _autoconnect(self):
        cfg = lib.load_cfg()
        host = cfg.get("host")
        if host:
            self.host_var_host = host
            self.connect()

    def connect(self):
        host = getattr(self, "host_var_host", None) or lib.load_cfg().get("host")
        if not host:
            self.state_q.put({"_err": "no TV address set"})
            return
        self.host = host
        self.conn_lbl.configure(text="connecting…", fg=ORANGE); self._dot_color(ORANGE)

        async def job():
            try:
                if self.client:
                    await lib.close_client(self.client)
                self.client = await lib.get_client(host)
                try:
                    await self.client.register_state_update_callback(self._on_state)
                except Exception:
                    pass
                self.app_titles, self.sources, self.apps_info = await self._load_catalog(self.client)
                model = (lib.tv_info_dict(self.client).get("system") or {}).get("modelName", "")
                self.state_q.put({"_conn": True, "_model": model})
            except Exception as e:
                self.state_q.put({"_conn": False, "_err": f"connect failed: {e}"})
        self._run(job())

    def pair(self):
        host = getattr(self, "host_var_host", None) or lib.load_cfg().get("host")
        if not host:
            self.state_q.put({"_err": "set a TV address first (README / lgtv.bat)"})
            return
        self.host = host
        self.conn_lbl.configure(text="PAIR: allow on TV…", fg=ORANGE); self._dot_color(ORANGE)

        async def job():
            try:
                if self.client:
                    await lib.close_client(self.client)
                self.client = await lib.get_client(host)
                try:
                    await self.client.register_state_update_callback(self._on_state)
                except Exception:
                    pass
                self.app_titles, self.sources, self.apps_info = await self._load_catalog(self.client)
                self.state_q.put({"_conn": True})
            except Exception as e:
                self.state_q.put({"_conn": False, "_err": f"pair failed: {e}"})
        self._run(job())

    async def _load_catalog(self, client):
        titles = {}
        apps_info = {}
        try:
            for a in (await client.get_apps() or []):
                if isinstance(a, dict) and a.get("id"):
                    aid = a["id"]
                    title = a.get("title", aid)
                    titles[aid] = title
                    apps_info[aid] = {
                        "id": aid,
                        "title": title,
                        "removable": bool(a.get("removable", False)),
                        "icon": a.get("largeIcon") or a.get("icon", ""),
                    }
        except Exception:
            pass
        sources = []
        try:
            sources = await client.get_inputs() or []
        except Exception:
            pass
        return titles, sources, apps_info

    # ------------------------------------------------------------------ live state
    async def _on_state(self, st):
        ch = st.current_channel if isinstance(st.current_channel, dict) else {}
        app_id = st.current_app_id
        self.state_q.put({
            "is_on": st.is_on, "screen_on": st.is_screen_on,
            "volume": st.volume, "muted": st.muted,
            "app_id": app_id, "app": self.app_titles.get(app_id, app_id or ""),
            "ch_num": ch.get("channelNumber", ""), "ch_name": ch.get("channelName", ""),
            "sound": st.sound_output,
        })

    def _poll(self):
        try:
            while True:
                self._apply(self.state_q.get_nowait())
        except queue.Empty:
            pass
        self.root.after(120, self._poll)

    def _apply(self, s):
        if "_err" in s:
            self.conn_lbl.configure(text=s["_err"][:44], fg=RED); self._dot_color(RED)
        if s.get("_conn") is True:
            self.conn_lbl.configure(text=f"connected · {self.host}", fg=GREEN); self._dot_color(GREEN)
            if s.get("_model"):
                self.model_lbl.configure(text=s["_model"])
            self._refresh_sources()
        elif s.get("_conn") is False:
            self.conn_lbl.configure(text=f"offline · {self.host}", fg=RED); self._dot_color(RED)

        self._last.update({k: v for k, v in s.items() if not k.startswith("_")})
        L = self._last

        if L.get("volume") is not None and "volume" in s:
            if not self._dragging_vol:
                self._vol_var.set(L["volume"])
                self.vol_val.configure(text=str(L["volume"]))
        if "muted" in s:
            muted = bool(L.get("muted"))
            self.mute_btn.configure_text("Muted" if muted else "Mute",
                                         fg="#3a1206" if muted else INK)
            self.mute_btn.set_fill(RED if muted else PANEL2)

        if "_screen_data" in s:
            self._update_screen_canvas(s["_screen_data"])

        if "is_on" in s:
            on = L.get("is_on")
            self.screen.configure(bg=SCREEN_ON if on else SCREEN_OFF)
            self.power_btn.set_fill(PANEL2 if on else RED)
            if not on:
                self.screen.delete("all")
                self._scr_id = self.screen.create_text(165, 80, text="Standby", fill=MUTED, font=("Segoe UI Semibold", 15))
                self._scr_sub = self.screen.create_text(165, 116, text="Tap Power to Turn On", fill=MUTED, font=SMALL_FONT)
            else:
                if not hasattr(self, "_last_screen_data"):
                    self.refresh_screen()

    def refresh_screen(self):
        async def job():
            try:
                if self.client is None or not self.client.is_connected():
                    return
                res = await self.client.request("tv/executeOneShot", {
                    "path": "/tmp/capture.png",
                    "method": "DISPLAY",
                    "format": "PNG"
                })
                img_url = res.get("imageUri")
                if img_url:
                    data = urllib.request.urlopen(img_url, timeout=3).read()
                    self.state_q.put({"_screen_data": data})
            except Exception:
                pass
        self._run(job())

    def toggle_screen_auto(self):
        self._screen_auto = not getattr(self, "_screen_auto", False)
        if self._screen_auto:
            self.auto_btn.configure_text("⏱️ Streaming", fg=GREEN)
            self._schedule_screen_auto()
        else:
            self.auto_btn.configure_text("⏱️ Auto", fg=INK)

    def _schedule_screen_auto(self):
        if getattr(self, "_screen_auto", False):
            self.refresh_screen()
            self.root.after(2500, self._schedule_screen_auto)

    def open_screen_window(self):
        if hasattr(self, "_screen_win") and self._screen_win and self._screen_win.winfo_exists():
            self._screen_win.lift()
            return
        win = tk.Toplevel(self.root)
        win.title("LG TV Screen — Live Monitor & Control")
        win.geometry("960x540")
        win.configure(bg="#000")
        self._screen_win = win

        canvas = tk.Canvas(win, bg="#000", highlightthickness=0)
        canvas.pack(fill="both", expand=True)
        self._win_canvas = canvas

        canvas.bind("<Motion>", self._pad_move)
        canvas.bind("<Button-1>", self._pad_down)
        canvas.bind("<ButtonRelease-1>", self._pad_up)
        canvas.bind("<Button-3>", lambda e: self.cmd(lambda c: c.button("BACK")))
        win.bind("<Key>", self._on_key)

        def on_resize(event):
            if getattr(self, "_last_screen_data", None):
                self._update_screen_canvas(self._last_screen_data)
        win.bind("<Configure>", on_resize)

        self.refresh_screen()

    def _update_screen_canvas(self, data):
        if not data:
            return
        self._last_screen_data = data
        try:
            orig_img = Image.open(io.BytesIO(data))

            # Update main window screen canvas (330x186)
            scaled = orig_img.resize((330, 186), Image.Resampling.BILINEAR)
            self._screen_photo = ImageTk.PhotoImage(scaled)
            self.screen.delete("all")
            self.screen.create_image(0, 0, anchor="nw", image=self._screen_photo)

            # Update pop-out window if open
            if hasattr(self, "_screen_win") and self._screen_win and self._screen_win.winfo_exists():
                ww = max(100, self._win_canvas.winfo_width())
                wh = max(100, self._win_canvas.winfo_height())
                target_w = ww
                target_h = int(ww * 9 / 16)
                if target_h > wh:
                    target_h = wh
                    target_w = int(wh * 16 / 9)
                win_scaled = orig_img.resize((target_w, target_h), Image.Resampling.BILINEAR)
                self._win_photo = ImageTk.PhotoImage(win_scaled)
                self._win_canvas.delete("all")
                x = (ww - target_w) // 2
                y = (wh - target_h) // 2
                self._win_canvas.create_image(x, y, anchor="nw", image=self._win_photo)
        except Exception:
            pass

    def _refresh_sources(self):
        labels = [f"{d.get('label','')} — {d.get('id','')}" for d in self.sources]
        if labels:
            try:
                self.src_box.configure(values=labels)
                self.src_box.current(0)
            except Exception:
                pass

    # --------------------------------------------------------------- app launcher
    def open_app_launcher(self):
        if not self.app_titles:
            self.state_q.put({"_err": "connect to load apps"})
            return
        top = tk.Toplevel(self.root); top.title("Manage Apps"); top.configure(bg=BG)
        top.geometry("500x520")
        top.resizable(False, True)

        hdr = tk.Frame(top, bg=BG); hdr.pack(fill="x", padx=16, pady=(14, 6))
        tk.Label(hdr, text="Installed Apps", font=TITLE_FONT, bg=BG, fg=INK).pack(side="left")
        tk.Label(hdr, text="Open or Remove apps", font=SMALL_FONT, bg=BG, fg=MUTED).pack(side="right", pady=(4, 0))

        canvas = tk.Canvas(top, bg=BG, highlightthickness=0)
        scrollbar = ttk.Scrollbar(top, orient="vertical", command=canvas.yview)
        frame = tk.Frame(canvas, bg=BG)
        frame.bind("<Configure>", lambda e: canvas.configure(scrollregion=canvas.bbox("all")))
        canvas.create_window((0, 0), window=frame, anchor="nw", width=465)
        canvas.configure(yscrollcommand=scrollbar.set)
        canvas.pack(side="left", fill="both", expand=True, padx=(16, 0), pady=(0, 14))
        scrollbar.pack(side="right", fill="y", padx=(0, 8), pady=(0, 14))

        items = sorted(self.app_titles.items(), key=lambda kv: kv[1].lower())
        for aid, title in items:
            info = self.apps_info.get(aid, {})
            removable = info.get("removable", False)

            row = tk.Frame(frame, bg=PANEL, highlightbackground=PANEL2, highlightthickness=1)
            row.pack(fill="x", pady=4)

            # Icon from cache
            icon_file = os.path.join(lib.HERE, "icon_cache", f"{aid}.png")
            if os.path.exists(icon_file):
                if aid not in self._icon_images:
                    try:
                        img = tk.PhotoImage(file=icon_file).subsample(3, 3)
                        self._icon_images[aid] = img
                    except Exception:
                        pass
            if aid in self._icon_images:
                tk.Label(row, image=self._icon_images[aid], bg=PANEL).pack(side="left", padx=8, pady=6)
            else:
                tk.Label(row, text="🔲", font=("Segoe UI", 16), bg=PANEL).pack(side="left", padx=8, pady=6)

            col = tk.Frame(row, bg=PANEL)
            col.pack(side="left", fill="both", expand=True, padx=4)
            tk.Label(col, text=title, font=("Segoe UI Semibold", 11), bg=PANEL, fg=INK, anchor="w").pack(anchor="w")
            badge = "Removable" if removable else "Protected System App"
            bcolor = GREEN if removable else MUTED
            tk.Label(col, text=badge, font=SMALL_FONT, bg=PANEL, fg=bcolor, anchor="w").pack(anchor="w")

            btn_box = tk.Frame(row, bg=PANEL)
            btn_box.pack(side="right", padx=8)

            RoundBtn(btn_box, "Open", (lambda a=aid: self._launch(a, top)), w=64, h=34,
                     fill=ACCENT, fg=SCREEN_INK).pack(side="left", padx=3)

            if removable:
                RoundBtn(btn_box, "Remove", (lambda a=aid, t=title: self._uninstall(a, t, top)),
                         w=72, h=34, fill="#ffdddd", fg=RED).pack(side="left", padx=3)

    def _launch(self, app_id, top):
        self.cmd(lambda c: c.launch_app(app_id))
        top.destroy()

    def _uninstall(self, app_id, title, top):
        from tkinter import messagebox
        if messagebox.askyesno("Uninstall App", f"Are you sure you want to uninstall '{title}' from your LG TV?"):
            async def job():
                try:
                    res = await self.client.request("com.webos.appInstallService/dev/remove", {"id": app_id})
                    if res.get("returnValue"):
                        self.state_q.put({"_toast": f"'{title}' uninstalled."})
                        return
                except Exception:
                    pass
                try:
                    await self.client.launch_app("com.webos.app.homeconnect")
                    await self.client.send_message(f"Tap Edit on TV to remove {title}")
                except Exception:
                    pass
                self.state_q.put({"_toast": f"Opened Home Dashboard on TV to remove {title}"})
            self._run(job())
            top.destroy()

    def on_close(self):
        async def bye():
            if self.client:
                await lib.close_client(self.client)
        try:
            self._run(bye()).result(timeout=3)
        except Exception:
            pass
        self._loop.call_soon_threadsafe(self._loop.stop)
        self.root.destroy()


def _ask_text(parent, title, prompt):
    dlg = tk.Toplevel(parent); dlg.title(title); dlg.configure(bg=PANEL)
    dlg.resizable(False, False)
    v = tk.StringVar()
    tk.Label(dlg, text=prompt, bg=PANEL, fg=INK, font=("Segoe UI", 10)).pack(padx=14, pady=(12, 4), anchor="w")
    e = tk.Entry(dlg, textvariable=v, bg=PANEL2, fg=INK, insertbackground=INK, relief="flat", font=("Segoe UI", 11))
    e.pack(fill="x", padx=14, ipady=4); e.focus_set()
    result = {}

    def done(_e=None):
        result["v"] = v.get(); dlg.destroy()
    e.bind("<Return>", done)
    row = tk.Frame(dlg, bg=PANEL); row.pack(pady=10)
    RoundBtn(row, "Send", done, w=80, h=36, fill=ACCENT, fg=SCREEN_INK).pack(side="left", padx=6)
    RoundBtn(row, "Cancel", lambda: dlg.destroy(), w=80, h=36).pack(side="left")
    dlg.transient(parent); dlg.grab_set(); parent.wait_window(dlg)
    return result.get("v")


def main():
    root = tk.Tk()
    app = RemoteApp(root)
    root.protocol("WM_DELETE_WINDOW", app.on_close)
    root.mainloop()


if __name__ == "__main__":
    main()
