#!/usr/bin/env python
"""Command-line remote for an LG webOS TV (2019+ / LG ThinQ AI).

Examples
    lgtv.py discover                 # find TV IP(s) on the LAN
    lgtv.py pair 192.168.1.50        # show pairing prompt on the TV, accept it
    lgtv.py state                     # power / volume / mute / input / app
    lgtv.py on                        #  (or: off)
    lgtv.py volup  ; lgtv.py voldown ; lgtv.py vol 25 ; lgtv.py mute
    lgtv.py ch 103                    # go to channel 103 (digit entry)
    lgtv.py chup     ; lgtv.py chdown
    lgtv.py inputs                    # list input/source ids
    lgtv.py input hdmi1               # switch source (accepts id or friendly name)
    lgtv.py apps                      # list installed apps (id + title)
    lgtv.py app netflix               # launch an app by title or id
    lgtv.py key HOME                  # send a raw remote key (see --list-keys)
    lgtv.py message "Hello from PC"   # show a toast on the TV
    lgtv.py raw com.webos.service...  '{"x":1}'   # advanced: arbitrary request

All commands remember the last TV address and client key in config.json.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys

import lgtv_lib as lib
from aiowebostv import WebOsTvCommandError


# --------------------------------------------------------------- async helpers
async def _with_client(host, coro_fn):
    client = await lib.get_client(host)
    try:
        return await coro_fn(client)
    finally:
        await lib.close_client(client)


async def _do_pair(host):
    print("Watch your TV screen now. A connection/allow prompt should appear.")
    print("Use the TV remote to select ALLOW within ~10 seconds.")
    client = await lib.get_client(host, allow_reprompt=True)
    name = lib.tv_device_name(client, host)
    print(f"Paired OK with: {name}  ({host})")
    await lib.close_client(client)


def _resolve_app(apps, want: str):
    w = want.strip().lower()
    for a in apps:
        if str(a.get("id", "")).lower() == w:
            return a
    for a in apps:
        if str(a.get("title", "")).lower() == w:
            return a
    for a in apps:
        if w in str(a.get("title", "")).lower():
            return a
    return None


def _resolve_input(devices, want: str):
    w = want.strip().lower()
    for d in devices:
        if str(d.get("id", "")).lower() == w:
            return d
    for d in devices:
        label = (str(d.get("label", "")) + " " + str(d.get("type", ""))).lower()
        if w in label:
            return d
    return None


# --------------------------------------------------------------- commands
async def cmd_state(client):
    st = client.tv_state
    on = "on" if st.is_on else "standby/off"
    print(f"Power      : {on}   (screen {'on' if st.is_screen_on else 'off'})")
    mm = "  (muted)" if st.muted else ""
    print(f"Volume     : {st.volume}{mm}")
    ch = st.current_channel
    if isinstance(ch, dict) and ch:
        print(f"Channel    : {ch.get('channelNumber')} {ch.get('channelName', '')}")
    app_id = st.current_app_id
    if app_id:
        title = app_id
        try:
            apps = st.apps or []
            items = apps.values() if isinstance(apps, dict) else apps
            for a in items:
                if isinstance(a, dict) and a.get("id") == app_id:
                    title = a.get("title", app_id)
                    break
        except Exception:
            pass
        print(f"Foreground : {title}  [{app_id}]")
    print(f"Sound out  : {st.sound_output}")


async def cmd_info(client):
    d = lib.tv_info_dict(client)
    for section in ("hello", "system", "software", "connection"):
        blk = d.get(section) or {}
        if not blk:
            continue
        print(f"[{section}]")
        for k in sorted(blk):
            print(f"   {k:22}: {blk[k]}")


async def cmd_inputs(client):
    devices = await client.get_inputs() or []
    if not devices:
        print("(no input devices reported)")
        return
    for d in devices:
        print(f"  {str(d.get('id', '')):26} {d.get('label', '')}  [{d.get('type', '')}]")


async def cmd_apps(client):
    apps = await client.get_apps() or []
    if not apps:
        print("(no apps reported)")
        return
    for a in sorted(apps, key=lambda x: str(x.get("title", ""))):
        print(f"  {str(a.get('id', '')):34} {a.get('title', '')}")


# --------------------------------------------------------------- CLI wiring
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="lgtv.py", description="LG webOS TV remote (CLI)")
    p.add_argument("--host", help="TV IP/hostname (overrides saved address)")
    sub = p.add_subparsers(dest="cmd", required=True)

    sp = sub.add_parser("discover", help="find the TV on the LAN")
    sp.add_argument("--scan", action="store_true", help="also sweep the /24 subnet (slower)")

    pp = sub.add_parser("pair", help="pair with the TV (accept prompt on screen)")
    pp.add_argument("ip", nargs="?", help="TV IP; omit to use saved host")

    sub.add_parser("set-host", help="save an address").add_argument("ip")
    sub.add_parser("host", help="show current address + stored keys")
    sub.add_parser("state", help="show power/vol/channel/input/app")
    sub.add_parser("info", help="show TV device/system info")

    sub.add_parser("on", help="power on / wake")
    sub.add_parser("off", help="standby / power off")
    sub.add_parser("wol", help="send Wake-on-LAN packet to wake TV from sleep")
    sub.add_parser("screen-off", help="turn screen off while keeping audio on")
    sub.add_parser("play", help="play media")
    sub.add_parser("pause", help="pause media")
    sub.add_parser("stop", help="stop media")
    sub.add_parser("rewind", help="rewind media")
    sub.add_parser("ff", help="fast-forward media")
    sub.add_parser("volup")
    sub.add_parser("voldown")
    sub.add_parser("mute")
    v = sub.add_parser("vol", help="set volume 0-100"); v.add_argument("level", type=int)
    c = sub.add_parser("ch", help="tune to a channel number"); c.add_argument("number")
    sub.add_parser("chup")
    sub.add_parser("chdown")

    sub.add_parser("inputs", help="list source/input ids")
    i = sub.add_parser("input", help="switch source by id or name"); i.add_argument("which")
    sub.add_parser("apps", help="list installed apps")
    a = sub.add_parser("app", help="launch app by title or id"); a.add_argument("which")
    ac = sub.add_parser("appclose", help="close app by id"); ac.add_argument("app_id")
    sub.add_parser("store", help="open LG Content Store (to install apps)")
    sub.add_parser("manage", help="open Home Dashboard (to remove apps)")
    un = sub.add_parser("uninstall", help="remove an app by id (experimental API call)"); un.add_argument("app_id")

    k = sub.add_parser("key", help="send a raw key name"); k.add_argument("name", nargs="?")
    k.add_argument("--list-keys", action="store_true", help="list known key names")
    m = sub.add_parser("message", help="show a toast message"); m.add_argument("text")

    mv = sub.add_parser("move", help="move Magic Remote cursor by dx,dy"); mv.add_argument("dx", type=int); mv.add_argument("dy", type=int)
    sub.add_parser("click", help="Magic Remote cursor click")
    sc = sub.add_parser("scroll", help="scroll by dx,dy"); sc.add_argument("dx", type=int, nargs="?", default=0); sc.add_argument("dy", type=int, nargs="?", default=0)

    r = sub.add_parser("raw", help="advanced: raw request URI [+ JSON payload]")
    r.add_argument("uri")
    r.add_argument("payload", nargs="?", default="{}")
    return p


async def _dispatch(client, args) -> None:
    cmd = args.cmd
    if cmd == "state":
        await cmd_state(client)
    elif cmd == "info":
        await cmd_info(client)
    elif cmd == "on":
        await client.power_on(); print("power on -> sent")
    elif cmd == "off":
        await client.power_off(); print("power off -> sent")
    elif cmd == "play":
        try:
            await client.play()
        except Exception:
            await client.button("PLAY")
        print("play -> sent")
    elif cmd == "pause":
        try:
            await client.pause()
        except Exception:
            await client.button("PAUSE")
        print("pause -> sent")
    elif cmd == "stop":
        try:
            await client.stop()
        except Exception:
            await client.button("STOP")
        print("stop -> sent")
    elif cmd == "rewind":
        try:
            await client.rewind()
        except Exception:
            await client.button("REWIND")
        print("rewind -> sent")
    elif cmd in ("ff", "fastforward"):
        try:
            await client.fast_forward()
        except Exception:
            await client.button("FASTFORWARD")
        print("fast-forward -> sent")
    elif cmd == "screen-off":
        try:
            await client.request("com.webos.service.tvpower/power/turnOffScreen")
        except Exception:
            await client.button("ENERGY_SAVING")
        print("screen-off -> sent")
    elif cmd == "volup":
        await client.volume_up(); print(f"volume up  (now {client.tv_state.volume})")
    elif cmd == "voldown":
        await client.volume_down(); print(f"volume down  (now {client.tv_state.volume})")
    elif cmd == "mute":
        await client.set_mute(True); print("mute -> on")
    elif cmd == "vol":
        await client.set_volume(max(0, min(100, args.level))); print(f"volume set -> {args.level}")
    elif cmd == "ch":
        for d in str(args.number):
            await client.button(d)
        print(f"dialed {args.number}")
    elif cmd == "chup":
        await client.channel_up(); print("channel up")
    elif cmd == "chdown":
        await client.channel_down(); print("channel down")
    elif cmd == "inputs":
        await cmd_inputs(client)
    elif cmd == "input":
        devices = await client.get_inputs() or []
        dev = _resolve_input(devices, args.which)
        if not dev:
            print(f"Input '{args.which}' not found. Run: lgtv.py inputs"); return
        await client.set_input(dev["id"]); print(f"input -> {dev.get('label', dev['id'])}")
    elif cmd == "apps":
        await cmd_apps(client)
    elif cmd == "app":
        apps = await client.get_apps() or []
        app = _resolve_app(apps, args.which)
        if not app:
            print(f"App '{args.which}' not found. Run: lgtv.py apps"); return
        await client.launch_app(app["id"]); print(f"launched {app.get('title', app['id'])}")
    elif cmd == "appclose":
        apps = await client.get_apps() or []
        app = _resolve_app(apps, args.app_id)
        target = app["id"] if app else args.app_id
        await client.close_app(target); print(f"closed {target}")
    elif cmd == "store":
        await client.launch_app("com.webos.app.discovery"); print("opened LG Content Store")
    elif cmd == "manage":
        await client.launch_app("com.webos.app.homeconnect"); print("opened Home Dashboard")
    elif cmd == "uninstall":
        # webOS 4.x does not expose remote app-uninstall (returns "no such service").
        # Open Home Dashboard so the user can remove it there with the Magic Pointer.
        print("This TV's firmware doesn't allow uninstalling apps over the network.")
        print("Opening Home Dashboard — tap Edit, then Remove on the app"
              + (f" (id: {args.app_id})" if args.app_id else "") + ".")
        await client.launch_app("com.webos.app.homeconnect")
    elif cmd == "key":
        if not args.name:
            print("Known key names:\n  " + ", ".join(lib.KEY_NAMES)); return
        await client.button(args.name); print(f"key {args.name}")
    elif cmd == "message":
        await client.send_message(args.text); print("toast sent")
    elif cmd == "move":
        await client.move(args.dx, args.dy); print(f"cursor move {args.dx},{args.dy}")
    elif cmd == "click":
        await client.click(); print("cursor click")
    elif cmd == "scroll":
        await client.scroll(args.dx, args.dy); print(f"scroll {args.dx},{args.dy}")
    elif cmd == "raw":
        payload = json.loads(args.payload)
        res = await client.request(args.uri, payload)
        print(json.dumps(res, indent=2, default=str))


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)

    if args.cmd == "discover":
        print("Searching the local network for an LG webOS TV ...")
        tvs = lib.discover(include_scan=args.scan)
        if tvs:
            print("\nTV candidate(s): " + ", ".join(tvs))
            print(f"Next:  lgtv.py pair {tvs[0]}")
        return 0

    if args.cmd == "host":
        cfg = lib.load_cfg()
        print("host :", cfg.get("host"))
        print("keys :")
        for h, k in cfg.get("keys", {}).items():
            print(f"    {h}  ->  {k[:8]}...{k[-6:]}")
        return 0

    if args.cmd == "set-host":
        lib.set_host(args.ip)
        print("saved host:", args.ip)
        return 0

    if args.cmd == "pair":
        host = args.ip or args.host or lib.load_cfg().get("host")
        if not host:
            print("Give an IP:  lgtv.py pair 192.168.1.50")
            return 2
        try:
            asyncio.run(_do_pair(host))
        except Exception as e:
            print(f"Pairing failed: {e}")
            print("Tip: TV must be ON and reachable; check firewall allows the app, "
                  "and in TV Settings enable 'Set as Home Network'/allow connections.")
            return 1
        return 0

    if args.cmd == "wol":
        host = args.host or lib.load_cfg().get("host")
        if lib.wake_tv(host):
            print(f"Wake-on-LAN magic packet sent to {host}")
            return 0
        else:
            print(f"Could not find MAC address for {host}. Pair or connect first.")
            return 1

    if args.cmd == "on":
        lib.wake_tv(args.host or lib.load_cfg().get("host"))

    # key --list-keys without connecting
    if args.cmd == "key" and args.list_keys:
        print("Known key names:\n  " + ", ".join(lib.KEY_NAMES))
        return 0

    if args.cmd == "raw":
        try:
            json.loads(args.payload)
        except ValueError:
            print("payload is not valid JSON"); return 2

    async def run():
        client = await lib.get_client(args.host)
        try:
            await _dispatch(client, args)
        finally:
            await lib.close_client(client)

    try:
        asyncio.run(run())
    except WebOsTvCommandError as e:
        print(f"TV rejected the command: {e}")
        return 1
    except ConnectionRefusedError:
        print("Could not reach the TV (connection refused). Is it on and paired?")
        return 1
    except OSError as e:
        print(f"Network error reaching TV: {e}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
