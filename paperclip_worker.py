"""Zero-Antigravity-quota Paperclip process worker for Chikkom LG TV Swarm."""

import argparse
import json
import py_compile
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def fetch_json(url: str, timeout: float = 4.0) -> dict:
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_status(url: str, timeout: float = 4.0) -> int:
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return resp.status


def run_tv_backend() -> dict:
    py_compile.compile(str(ROOT / "web_remote.py"), doraise=True)
    py_compile.compile(str(ROOT / "lgtv_lib.py"), doraise=True)
    state = fetch_json("http://127.0.0.1:8088/api/state")
    return {
        "role": "tv-backend",
        "py_compile": "ok",
        "tv_host": state.get("host"),
        "power": state.get("power"),
        "connected": state.get("connected"),
        "detecting": state.get("detecting"),
    }


def run_ui() -> dict:
    status = fetch_status("http://127.0.0.1:8088/")
    html = (ROOT / "remote.html").read_text(encoding="utf-8")
    return {
        "role": "ui",
        "http_status": status,
        "remote_html_bytes": len(html),
        "has_api_state": "/api/state" in html,
    }


def run_qa() -> dict:
    tv_state = fetch_json("http://127.0.0.1:8088/api/state")
    pc_health = fetch_json("http://127.0.0.1:3100/api/health")
    return {
        "role": "qa",
        "web_remote_status": 200 if tv_state else 0,
        "paperclip_status": pc_health.get("status"),
        "tv_model": tv_state.get("model"),
        "tv_power": tv_state.get("power"),
    }


def run_ceo() -> dict:
    pc_health = fetch_json("http://127.0.0.1:3100/api/health")
    tv_state = fetch_json("http://127.0.0.1:8088/api/state")
    return {
        "role": "ceo",
        "paperclip": pc_health.get("status"),
        "tv_remote": "online" if tv_state else "offline",
        "tv_connected": tv_state.get("connected"),
    }


HANDLERS = {
    "tv-backend": run_tv_backend,
    "ui": run_ui,
    "qa": run_qa,
    "ceo": run_ceo,
}


def main() -> int:
    parser = argparse.ArgumentParser(description="Paperclip process worker")
    parser.add_argument("--role", choices=sorted(HANDLERS), required=True)
    args = parser.parse_args()
    result = HANDLERS[args.role]()
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
