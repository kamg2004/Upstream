"""Fetching with retries, for every source."""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

ENV_FILE = os.path.join(os.path.dirname(__file__), "..", ".env")


def get(url: str, headers: dict[str, str] | None = None, tries: int = 3, pause: float = 6, patience: float = 45) -> bytes:
    """The answer to one request. Waits longer after every failure, but gives up on a silent source within three minutes."""
    host = urllib.parse.urlsplit(url).hostname or ""
    if any(blocked and blocked in host for blocked in os.environ.get("UPSTREAM_BLOCK", "").split(",")):
        raise ConnectionError(f"{host} is blocked for a test")
    request = urllib.request.Request(url, headers={"User-Agent": "upstream-pipeline"} | (headers or {}))
    for attempt in range(1, tries + 1):
        try:
            with urllib.request.urlopen(request, timeout=patience) as answer:
                return answer.read()
        except urllib.error.HTTPError as error:
            # A wrong key or address stays wrong, so only try again when the server is at fault.
            if attempt == tries or error.code in (400, 401, 403, 404):
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == tries:
                raise
        time.sleep(pause * 2 ** (attempt - 1))
    raise AssertionError("unreachable")


def get_json(url: str, headers: dict[str, str] | None = None, **options) -> dict | list:
    return json.loads(get(url, headers, **options))


def secret(name: str) -> str | None:
    """A key from the environment (GitHub's secrets) or from .env on this computer."""
    if os.environ.get(name):
        return os.environ[name]
    if os.path.exists(ENV_FILE):
        with open(ENV_FILE, encoding="utf-8") as file:
            for line in file:
                key, _, value = line.strip().partition("=")
                if key == name and value:
                    return value.strip("\"'")
    return None
