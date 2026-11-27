"""Deflate + base64url codec for shareable playground links.

Both sides are dependency-free: Python uses the stdlib `zlib`, the browser uses
`DecompressionStream('deflate-raw')` + `atob`. The payload is UTF-8 text, so
non-ASCII project names survive the round trip.
"""

from __future__ import annotations

import base64
import zlib

PREFIX = "z1."


def encode(text: str) -> str:
    raw = zlib.compress(text.encode("utf-8"), 9)
    return PREFIX + base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode(payload: str) -> str:
    body = payload[len(PREFIX) :] if payload.startswith(PREFIX) else payload
    padded = body + "=" * (-len(body) % 4)
    return zlib.decompress(base64.urlsafe_b64decode(padded.encode("ascii"))).decode("utf-8")
