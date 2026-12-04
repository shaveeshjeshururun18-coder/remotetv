"""Standalone Windows Desktop App launcher for SSJ Click (native WebView2 window + Mini-Remote mode)."""
from __future__ import annotations

import ctypes
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser

import lgtv_lib as lib
import web_remote


def _port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def _start_backend(port: int) -> None:
    os.environ["LGTV_PORT"] = str(port)
    web_remote.main()


class _DesktopWindowApi:
    def __init__(self) -> None:
        self._win = None
        self._mini = False

    def attach(self, win) -> None:
        self._win = win

    def toggle_mini_mode(self) -> dict:
        if self._win is None:
            return {"ok": False, "mini": False}
        self._mini = not self._mini
        try:
            if self._mini:
                try:
                    self._win.restore()
                except Exception:
                    pass
                sw = ctypes.windll.user32.GetSystemMetrics(0)
                sh = ctypes.windll.user32.GetSystemMetrics(1)
                w, h = 420, 148
                self._win.resize(w, h)
                self._win.move(max(12, sw - w - 20), max(12, sh - h - 60))
                self._win.on_top = True
            else:
                self._win.on_top = False
                self._win.resize(1360, 860)
                self._win.move(40, 20)
                try:
                    self._win.maximize()
                except Exception:
                    pass
        except Exception:
            pass
        return {"ok": True, "mini": self._mini}


def _open_app_window(url: str) -> None:
    # Primary: native desktop app window via pywebview (Edge WebView2 on Windows)
    try:
        import webview  # type: ignore

        api = _DesktopWindowApi()
        win = webview.create_window(
            "SSJ Click",
            url,
            js_api=api,
            width=1360,
            height=860,
            min_size=(360, 130),
            maximized=True,
            background_color="#08090d",
        )
        api.attach(win)
        webview.start()
        return
    except Exception:
        pass

    # Fallback: Edge/Chrome frameless --app window (no address bar or tabs)
    for exe in (
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ):
        if os.path.exists(exe):
            subprocess.Popen([exe, f"--app={url}", "--window-size=1200,860"])
            return

    webbrowser.open(url)


def main() -> None:
    port = int(os.environ.get("LGTV_PORT", "8088"))

    # Persist config.json beside the .exe when frozen with PyInstaller
    if getattr(sys, "frozen", False):
        exe_dir = os.path.dirname(sys.executable)
        ext_cfg = os.path.join(exe_dir, "config.json")
        bundled_cfg = os.path.join(getattr(sys, "_MEIPASS", exe_dir), "config.json")
        if not os.path.exists(ext_cfg) and os.path.exists(bundled_cfg):
            try:
                shutil.copy2(bundled_cfg, ext_cfg)
            except OSError:
                pass
        if os.path.exists(ext_cfg):
            lib.CFG_PATH = ext_cfg

    url = f"http://127.0.0.1:{port}"
    if not _port_open(port):
        threading.Thread(target=_start_backend, args=(port,), daemon=True).start()
        for _ in range(30):
            if _port_open(port):
                break
            time.sleep(0.25)

    _open_app_window(url)


if __name__ == "__main__":
    main()
