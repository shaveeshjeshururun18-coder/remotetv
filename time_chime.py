#!/usr/bin/env python
"""Show the current time as a toast on the LG TV.

Designed to be run every 30 minutes by Windows Task Scheduler (see
setup_time_chime.ps1). If the TV is off / unreachable it exits quietly so the
scheduled task never throws.
"""
import asyncio
import datetime
import sys

import lgtv_lib as lib


def now_text() -> str:
    t = datetime.datetime.now()
    hour = t.strftime("%I").lstrip("0") or "12"
    return f"Time  {hour}:{t.strftime('%M %p')}"


async def main() -> int:
    # Respect the "TV notifications" switch: if it's OFF, don't chime at all.
    if not lib.load_cfg().get("notify_enabled", False):
        return 0
    text = now_text()
    try:
        client = await lib.get_client()
        try:
            await client.send_message(text)
        finally:
            await lib.close_client(client)
    except Exception:
        # TV off / not on the network — do nothing, exit clean.
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
