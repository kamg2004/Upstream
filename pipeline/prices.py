"""Day-ahead prices as the site shows them: per zone, and the gap across every border."""

from __future__ import annotations

import json
from pathlib import Path

import smard

BORDERS = [b["zones"] for b in json.loads((Path(__file__).parents[1] / "site/public/data/price-zones.json").read_text())["borders"]]


def build(date: str, prices: dict[str, list]) -> dict:
    zones = {}
    for zone, points in prices.items():
        values = [price for _, price in points]
        zones[zone] = {
            "name": smard.NAMES[zone],
            "avg": sum(values) / len(values),
            "low": min(points, key=lambda p: p[1]),
            "high": max(points, key=lambda p: p[1]),
            "points": values,
        }
    borders = []
    for a, b in BORDERS:
        if a in zones and b in zones and len(zones[a]["points"]) == len(zones[b]["points"]):
            gaps = [abs(x - y) for x, y in zip(zones[a]["points"], zones[b]["points"])]
            borders.append({"zones": [a, b], "names": [smard.NAMES[a], smard.NAMES[b]], "gap": abs(zones[a]["avg"] - zones[b]["avg"]), "gaps": gaps})
    source = {"source": "SMARD, Bundesnetzagentur", "url": smard.PAGE, "date": date, "key": "smard"}
    return {
        "date": date,
        "provenance": {
            "price": source | {"kind": "reported", "note": "Day-ahead auction price for one quarter of an hour, Brussels time."},
            "average": source | {"kind": "calculated", "note": "Average of the day's quarter-hour auction prices."},
            "gap": source | {"kind": "calculated", "note": "Difference between the two zones' prices."},
        },
        "times": [minute for minute, _ in max(prices.values(), key=len)],
        "zones": dict(sorted(zones.items(), key=lambda z: -z[1]["avg"])),
        "borders": sorted(borders, key=lambda b: -b["gap"]),
    }
