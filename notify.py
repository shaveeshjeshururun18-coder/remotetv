#!/usr/bin/env python
"""Send a toast message to the LG TV — but only if notifications are enabled.

Usage:
    notify.py "Dinner's ready"
    notify.py "Build finished" --force     # ignore the enabled/disabled switch

The enabled/disabled switch is the same one in the web remote (config.json ->
"notify_enabled"). This lets other scripts/automations push to the TV without
spamming it when you've switched notifications off.
"""
import asyncio
import sys

import lgtv_lib as lib


async def go(text: str, force: bool) -> int:
    cfg = lib.load_cfg()
    if not force and not cfg.get("notify_enabled", False):
        print("notifications are disabled — enable them in the web remote, "
              "or pass --force")
        return 1
    client = await lib.get_client()
    try:
        await client.send_message(text)
    finally:
        await lib.close_client(client)
    print("toast sent:", text)
    return 0


def main() -> int:
    argv = sys.argv[1:]
    force = "--force" in argv
    parts = [a for a in argv if a != "--force"]
    if not parts:
        print('usage: notify.py "message text" [--force]')
        return 2
    try:
        return asyncio.run(go(" ".join(parts), force))
    except Exception as e:
        print("error:", e)
        return 1


if __name__ == "__main__":
    sys.exit(main())
