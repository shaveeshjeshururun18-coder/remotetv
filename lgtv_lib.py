"""Shared helpers for the LG webOS TV remote.

Wraps aiowebostv with:
  * persistent client-key storage (so you only pair once per TV)
  * a connect() helper that triggers the on-screen pairing prompt
  * LAN discovery (SSDP + TCP probe of the webOS app-manager port 3000/3001)
"""
from __future__ import annotations

import asyncio
import dataclasses
import json
import os
import re
import socket
import subprocess
import threading
import time

from aiowebostv import WebOsClient, WebOsTvPairError, WebOsTvCommandError

HERE = os.path.dirname(os.path.abspath(__file__))
CFG_PATH = os.path.join(HERE, "config.json")

WS_PORT = 3000
WSS_PORT = 3001


# --------------------------------------------------------------------------- config
def load_cfg() -> dict:
    try:
        with open(CFG_PATH, "r", encoding="utf-8") as fh:
            cfg = json.load(fh)
    except (OSError, ValueError):
        cfg = {}
    cfg.setdefault("host", None)
    cfg.setdefault("keys", {})
    cfg.setdefault("macs", {})
    return cfg


def save_cfg(cfg: dict) -> None:
    tmp = CFG_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, indent=2)
    os.replace(tmp, CFG_PATH)


def set_host(host: str) -> dict:
    cfg = load_cfg()
    cfg["host"] = host
    save_cfg(cfg)
    return cfg


# --------------------------------------------------------------------------- connect
def get_arp_table() -> dict[str, str]:
    """Return a {ip: lowercase_mac} map parsed from the OS ARP cache."""
    table: dict[str, str] = {}
    try:
        out = subprocess.check_output(
            ["arp", "-a"],
            text=True,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        for line in out.splitlines():
            m = re.search(
                r"(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})",
                line,
                re.I,
            )
            if m:
                table[m.group(1)] = m.group(2).replace("-", ":").lower()
    except Exception:
        pass
    return table


def _migrate_key_for_mac(cfg: dict, ip: str, mac: str | None) -> bool:
    """If this physical TV MAC was previously paired at another IP, reuse its key."""
    if not mac:
        return False
    mac = mac.lower()
    changed = False
    macs = cfg.setdefault("macs", {})
    keys = cfg.setdefault("keys", {})
    if macs.get(ip) != mac:
        macs[ip] = mac
        changed = True
    if not keys.get(ip):
        for old_ip, old_mac in list(macs.items()):
            if str(old_mac).lower() == mac and keys.get(old_ip):
                keys[ip] = keys[old_ip]
                changed = True
                break
    return changed


def resolve_live_host(
    cfg: dict | None = None,
    *,
    include_scan: bool = False,
) -> tuple[str | None, str | None]:
    """Find the live LG webOS TV IP on the LAN, handling DHCP IP changes via MAC/SSDP.

    Checks saved host first (verifying MAC hasn't been reassigned to another device),
    then checks known keys, ARP MAC matches, SSDP discovery, and optionally a /24 scan.
    """
    if cfg is None:
        cfg = load_cfg()
    arp_map = get_arp_table()
    macs = cfg.get("macs") or {}
    keys = cfg.get("keys") or {}
    known_macs = {str(m).lower() for m in macs.values() if m}

    def has_webos_port(ip: str, timeout: float = 0.4) -> bool:
        return _port_open(ip, WS_PORT, timeout) or _port_open(ip, WSS_PORT, timeout)

    saved_host = cfg.get("host")
    if saved_host and has_webos_port(saved_host, 0.45):
        expected_mac = str(macs.get(saved_host) or "").lower()
        live_mac = arp_map.get(saved_host) or get_mac_for_ip(saved_host)
        if not (expected_mac and live_mac and live_mac.lower() != expected_mac):
            if live_mac and _migrate_key_for_mac(cfg, saved_host, live_mac):
                save_cfg(cfg)
            return saved_host, live_mac or (expected_mac or None)

    # Prioritized quick candidates: ARP MAC matches -> SSDP -> previously paired IPs
    quick_candidates: list[str] = []
    for ip, mac in arp_map.items():
        if mac in known_macs and ip not in quick_candidates:
            quick_candidates.append(ip)
    for ip in sorted(_ssdp_ips(timeout=1.2)):
        if ip not in quick_candidates:
            quick_candidates.append(ip)
    for ip in keys:
        if ip not in quick_candidates:
            quick_candidates.append(ip)

    for ip in quick_candidates:
        if has_webos_port(ip, 0.4):
            live_mac = arp_map.get(ip) or get_mac_for_ip(ip)
            changed = _migrate_key_for_mac(cfg, ip, live_mac)
            if cfg.get("host") != ip:
                cfg["host"] = ip
                changed = True
            if changed:
                save_cfg(cfg)
            return ip, live_mac

    if include_scan:
        found = discover(include_scan=True, verbose=False)
        if found:
            arp_map = get_arp_table()
            # Prefer a candidate matching one of our known TV MACs
            for ip in found:
                live_mac = arp_map.get(ip) or get_mac_for_ip(ip)
                if live_mac and live_mac.lower() in known_macs:
                    _migrate_key_for_mac(cfg, ip, live_mac)
                    cfg["host"] = ip
                    save_cfg(cfg)
                    return ip, live_mac
            ip = found[0]
            live_mac = arp_map.get(ip) or get_mac_for_ip(ip)
            _migrate_key_for_mac(cfg, ip, live_mac)
            cfg["host"] = ip
            save_cfg(cfg)
            return ip, live_mac

    return None, None


async def get_client(
    host: str | None = None,
    *,
    allow_reprompt: bool = True,
    auto_discover: bool = True,
) -> WebOsClient:
    """Connect to the TV and return a registered WebOsClient.

    On first use (no stored key) this raises the on-screen pairing prompt; accept
    it on the TV within ~10 seconds.  If a stored key was rejected (e.g. you removed
    the device from the TV), we clear it and retry once so you can re-pair.
    """
    cfg = load_cfg()
    explicit_host = host is not None
    if not host:
        if auto_discover:
            resolved, _mac = await asyncio.to_thread(resolve_live_host, cfg, include_scan=False)
            if not resolved:
                resolved, _mac = await asyncio.to_thread(resolve_live_host, cfg, include_scan=True)
            host = resolved or cfg.get("host")
        else:
            host = cfg.get("host")
    if not host:
        raise RuntimeError(
            "No live LG TV found on the network. Make sure the TV is ON and on the same Wi-Fi."
        )

    cfg = load_cfg()
    mac = get_mac_for_ip(host)
    if _migrate_key_for_mac(cfg, host, mac):
        save_cfg(cfg)

    client_key = cfg["keys"].get(host)
    if not client_key and not allow_reprompt:
        raise RuntimeError(f"TV at {host} is not paired yet. Click Pair or run lgtv.py pair {host}.")

    client = WebOsClient(host, client_key=client_key)
    try:
        await client.connect()
    except WebOsTvPairError:
        # A stale key was rejected -> drop it and let the caller re-pair.
        if allow_reprompt and cfg["keys"].get(host):
            cfg["keys"].pop(host, None)
            save_cfg(cfg)
            client = WebOsClient(host, client_key=None)
            await client.connect()
        else:
            await close_client(client)
            raise
    except Exception:
        await close_client(client)
        if not explicit_host and auto_discover:
            resolved, _mac = await asyncio.to_thread(resolve_live_host, cfg, include_scan=True)
            if resolved and resolved != host:
                host = resolved
                cfg = load_cfg()
                client = WebOsClient(host, client_key=cfg["keys"].get(host))
                await client.connect()
            else:
                raise
        else:
            raise

    # Persist the (possibly brand-new) client key and TV MAC address.
    cfg_changed = False
    if client.client_key and cfg["keys"].get(host) != client.client_key:
        cfg["keys"][host] = client.client_key
        cfg["host"] = host
        cfg_changed = True
    elif cfg.get("host") != host:
        cfg["host"] = host
        cfg_changed = True

    mac = cfg.get("macs", {}).get(host) or get_mac_for_ip(host)
    if mac and cfg.get("macs", {}).get(host) != mac:
        cfg.setdefault("macs", {})[host] = mac
        cfg_changed = True

    if cfg_changed:
        save_cfg(cfg)
    return client


def get_mac_for_ip(ip: str) -> str | None:
    """Best-effort lookup of a device MAC address from the Windows ARP cache."""
    mac = get_arp_table().get(ip)
    if mac:
        return mac
    try:
        out = subprocess.check_output(
            ["arp", "-a", ip],
            text=True,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        m = re.search(r"([0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2})", out, re.I)
        if m:
            return m.group(1).replace("-", ":").lower()
    except Exception:
        pass
    return None


def send_wol(mac_address: str, broadcast: str = "255.255.255.255", port: int = 9) -> bool:
    """Broadcast a Wake-on-LAN magic packet to wake the TV from deep sleep."""
    clean_mac = re.sub(r"[^0-9A-Fa-f]", "", mac_address)
    if len(clean_mac) != 12:
        return False
    try:
        hw_addr = bytes.fromhex(clean_mac)
        magic_packet = b"\xff" * 6 + hw_addr * 16
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            s.sendto(magic_packet, (broadcast, port))
        return True
    except Exception:
        return False


def wake_tv(host: str | None = None) -> bool:
    """Wake the TV using its saved MAC address (or all known TV MACs)."""
    cfg = load_cfg()
    host = host or cfg.get("host")
    macs_map = cfg.get("macs") or {}
    sent = False
    target_mac = None
    if host:
        target_mac = macs_map.get(host) or get_mac_for_ip(host)
    if target_mac:
        if macs_map.get(host) != target_mac:
            cfg.setdefault("macs", {})[host] = target_mac
            save_cfg(cfg)
        sent = send_wol(target_mac) or sent
    # Also send WoL to any unique known TV MACs in config (handles DHCP lease changes while asleep)
    for m in {str(v).lower() for v in macs_map.values() if v}:
        if not target_mac or m != target_mac.lower():
            sent = send_wol(m) or sent
    return sent


async def close_client(client: WebOsClient) -> None:
    try:
        await client.disconnect()
    except Exception:
        pass
    try:
        if getattr(client, "client_session", None) is not None:
            await client.close_client_session()
    except Exception:
        pass


# --------------------------------------------------------------------------- discovery
def _local_subnet() -> tuple[str, str]:
    """Best-effort: local IPv4 + /24 network prefix string like '192.168.1'."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except OSError:
        ip = "127.0.0.1"
    finally:
        s.close()
    prefix = ".".join(ip.split(".")[:3])
    return ip, prefix


def _ssdp_ips(timeout: float = 3.0) -> set[str]:
    """Send an M-SEARCH and return IPv4 addresses from any SSDP LOCATION headers."""
    req = (
        "M-SEARCH * HTTP/1.1\r\n"
        "HOST: 239.255.255.250:1900\r\n"
        'MAN: "ssdp:discover"\r\n'
        "MX: 2\r\n"
        "ST: ssdp:all\r\n"
        "\r\n"
    ).encode()
    found: set[str] = set()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.settimeout(0.3)
    try:
        sock.sendto(req, ("239.255.255.250", 1900))
    except OSError:
        pass
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            data, addr = sock.recvfrom(4096)
        except socket.timeout:
            continue
        except OSError:
            break
        text = data.decode("utf-8", "ignore")
        m = re.search(r"location:\s*https?://([\d\.]+)", text, re.I)
        if m:
            found.add(m.group(1))
        elif addr[0] not in ("239.255.255.250",):
            # Some devices reply with their source address and no LOCATION.
            m2 = re.search(r"server:.*LG", text, re.I)
            if m2:
                found.add(addr[0])
    sock.close()
    return found


def _port_open(ip: str, port: int, timeout: float = 0.5) -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        return s.connect_ex((ip, port)) == 0
    except OSError:
        return False
    finally:
        s.close()


def _probe_into(idx: int, prefix: str, local: str, out: list) -> None:
    cand = f"{prefix}.{idx}"
    if cand == local:
        return
    if _port_open(cand, WS_PORT, 0.35) or _port_open(cand, WSS_PORT, 0.35):
        out.append(cand)


def _candidate_ips(include_scan: bool = False) -> list[str]:
    ips = set(_ssdp_ips())
    local, prefix = _local_subnet()
    if include_scan:
        sem = threading.Semaphore(64)

        def guarded(i: int) -> None:
            with sem:
                _probe_into(i, prefix, local, results)

        results: list[str] = []
        threads: list[threading.Thread] = []
        for i in range(1, 255):
            t = threading.Thread(target=guarded, args=(i,))
            t.daemon = True
            threads.append(t)
            t.start()
        for t in threads:
            t.join()
        ips.update(results)
    # de-dupe, keep stable order, drop our own host
    ordered = []
    for ip in sorted(ips):
        if ip != local:
            ordered.append(ip)
    return ordered


def discover(*, include_scan: bool = False, verbose: bool = True) -> list[str]:
    """Return IPs that look like an LG/webOS TV (SSDP + open webOS port 3000/3001)."""
    cands = _candidate_ips(include_scan=include_scan)
    tvs: list[str] = []
    for ip in cands:
        open_port = None
        if _port_open(ip, WS_PORT):
            open_port = WS_PORT
        elif _port_open(ip, WSS_PORT):
            open_port = WSS_PORT
        if open_port:
            tvs.append(ip)
            if verbose:
                print(f"  [found] {ip}:{open_port}  (webOS app-manager responding)")
        elif verbose:
            print(f"  [skip ] {ip}  (SSDP device, but webOS port closed)")
    if verbose and not tvs:
        print("  No TV found. Make sure the TV is ON, on the same Wi-Fi, "
              "and try:  lgtv.py discover --scan")
    return tvs


# --------------------------------------------------------------------------- info
def tv_info_dict(client) -> dict:
    """Return client.tv_info as a plain nested dict (it is a dataclass, not a dict)."""
    ti = getattr(client, "tv_info", None)
    if ti is None:
        return {}
    return dataclasses.asdict(ti) if dataclasses.is_dataclass(ti) else dict(ti)


def tv_device_name(client, fallback: str = "") -> str:
    d = tv_info_dict(client)
    hello = d.get("hello") or {}
    system = d.get("system") or {}
    return hello.get("device-name") or system.get("modelName") or fallback


# --------------------------------------------------------------------------- key names
# Common webOS "button" key names for the  lgtv.py key  command:
KEY_NAMES = [
    "POWER", "HOME", "MENU", "BACK", "EXIT", "INFO", "AD", "CAPTION", "PROGRAM",
    "UP", "DOWN", "LEFT", "RIGHT", "ENTER", "OK", "RED", "GREEN", "YELLOW", "BLUE",
    "VOLUP", "VOLDOWN", "MUTE", "CH_UP", "CH_DOWN", "ASPECT", "SIGNAL", "3D", "FAV",
    "PLAY", "PAUSE", "STOP", "REWIND", "FASTFORWARD", "RECORD",
    "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
]
