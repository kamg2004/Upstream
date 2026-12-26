"""ENTSOG: the readings of Europe's gas grid operators.

Two downloads describe a gas day: what flowed at every point, and what each
point is. This module fetches them, keeps the raw answers, and joins them.
"""

from __future__ import annotations

import gzip
import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date
from pathlib import Path

API = "https://transparency.entsog.eu/api/v1"
RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
PAUSE = 6  # seconds; several requests within a few seconds get a 503


def flows_url(day: str) -> str:
    return (
        f"{API}/operationaldatas?indicator=Physical%20Flow&periodType=day"
        f"&timezone=CET&from={day}&to={day}&limit=-1"
    )


POINTS_URL = f"{API}/operatorpointdirections?limit=-1"


@dataclass(frozen=True)
class Reading:
    """What one operator metered at one point, in one direction."""

    operator: str
    point: str
    label: str
    direction: str  # "entry" into the operator's grid, or "exit" from it
    kind: str  # ENTSOG's pointType
    country: str
    neighbour: str | None
    neighbour_operator: str | None
    gwh: float | None  # None when the operator left the reading empty
    provisional: bool
    same_as: str | None  # "operator/point" that meters the same gas, says ENTSOG


def download(days: list[str], folder: Path | None = None) -> Path:
    """Save the raw answers for the given gas days, one request at a time."""
    folder = folder or RAW / date.today().isoformat()
    folder.mkdir(parents=True, exist_ok=True)
    wanted = {f"entsog-flows-{d}.json.gz": flows_url(d) for d in days}
    wanted["entsog-points.json.gz"] = POINTS_URL
    for name, url in wanted.items():
        body = _get(url)
        rows_of(json.loads(body))  # fails here rather than after saving junk
        (folder / name).write_bytes(gzip.compress(body, mtime=0))
        time.sleep(PAUSE)
    return folder


def _get(url: str, tries: int = 5) -> bytes:
    for attempt in range(1, tries + 1):
        try:
            with urllib.request.urlopen(url, timeout=120) as answer:
                return answer.read()
        except (urllib.error.URLError, TimeoutError):
            if attempt == tries:
                raise
            time.sleep(PAUSE * 2**attempt)
    raise AssertionError("unreachable")


def rows_of(answer: dict) -> list[dict]:
    """The list in an ENTSOG answer. Its name changes from call to call."""
    for name, value in answer.items():
        if name != "meta" and isinstance(value, list):
            return value
    raise ValueError("ENTSOG answer holds no list of rows")


def load(folder: Path, day: str) -> list[Reading]:
    """Join the flows of one gas day to the description of their points."""
    points: dict[tuple, dict] = {}
    for p in _read(folder / "entsog-points.json.gz"):
        key = (p["operatorKey"], p["pointKey"], p["directionKey"])
        # A point can have several rows; the one that names another country wins.
        if key not in points or p["adjacentCountry"] != p["tSOCountry"]:
            points[key] = p

    readings = []
    for f in _read(folder / f"entsog-flows-{day}.json.gz"):
        p = points.get((f["operatorKey"], f["pointKey"], f["directionKey"]))
        if p is None:
            continue  # retired points; none of them carries a flow
        if f["unit"] != "kWh/d":
            raise ValueError(f"{f['pointLabel']} is in {f['unit']}, expected kWh/d")
        empty = f["value"] in (None, "")
        readings.append(
            Reading(
                operator=f["operatorKey"],
                point=f["pointKey"],
                label=f["pointLabel"],
                direction=f["directionKey"],
                kind=p["pointType"],
                country=p["tSOCountry"],
                neighbour=p["adjacentCountry"] or None,
                neighbour_operator=p["adjacentOperatorKey"] or None,
                gwh=None if empty else float(f["value"]) / 1e6,
                provisional=f["flowStatus"] == "Provisional",
                same_as=(p["isPipeInPipe"] and p["pipeInPipeWithTsoKey"]) or None,
            )
        )
    return readings


def _read(path: Path) -> list[dict]:
    with gzip.open(path) as file:
        return rows_of(json.load(file))
