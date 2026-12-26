"""Shapes that don't change from day to day: price zones, their borders, and pipelines.

Needs shapely, so it runs by hand after a new download, not in every update:
python pipeline/shapes.py
"""

from __future__ import annotations

import json
from itertools import combinations
from pathlib import Path

from shapely import get_parts, line_merge, set_precision, simplify
from shapely.geometry import LineString, MultiLineString, Point, mapping, shape
from shapely.ops import unary_union

from publish import OUT, write
from smard import NAMES

MANUAL = Path(__file__).resolve().parents[1] / "data" / "manual"
DETAIL = 0.02  # degrees, about 2 km
PIPE_DETAIL = 0.04
TOUCHING = 0.06  # the zone shapes don't meet exactly


def price_zones() -> dict:
    zones = {z: _zone(z) for z in NAMES}
    borders = []
    for a, b in combinations(zones, 2):
        edge = zones[a].boundary.intersection(zones[b].buffer(TOUCHING))
        lines = [p for p in get_parts(edge) if p.geom_type == "LineString" and not p.is_empty]
        line = simplify(line_merge(MultiLineString(lines)), DETAIL) if lines else LineString()
        if line.length < 0.4:  # they touch in a corner or not at all
            continue
        borders.append({"zones": [a, b], "lines": [_points(p) for p in get_parts(line) if p.length > 0.05]})
    features = [
        {"type": "Feature", "properties": {"zone": z, "name": NAMES[z]}, "geometry": mapping(set_precision(simplify(g, DETAIL), 0.001))}
        for z, g in zones.items()
    ]
    return {
        "shapes": {"type": "FeatureCollection", "features": features},
        "centres": {z: _points(LineString([_centre(g)] * 2))[0] for z, g in zones.items()},
        "borders": borders,
    }


def _zone(zone: str):
    file = json.loads((MANUAL / "price-zones" / f"{zone}.geojson").read_text(encoding="utf-8"))
    whole = unary_union([shape(f["geometry"]).buffer(0) for f in file["features"]])
    parts = [p for p in get_parts(whole) if p.area > 0.02 and Point(5, 50).distance(p) < 30]  # leaves out overseas parts
    return unary_union(parts or [whole])


def _centre(zone) -> Point:
    return max(get_parts(zone), key=lambda p: p.area).representative_point()


def pipelines() -> list[dict]:
    """Gas pipelines in use, with routes to about 4 km."""
    file = json.loads((MANUAL / "gem_gas_pipelines_europe.geojson").read_text(encoding="utf-8"))
    out = []
    for f in file["features"]:
        p = f["properties"]
        if p["Status"] not in ("operating", "mothballed"):
            continue
        lines = [_points(part) for part in get_parts(simplify(shape(f["geometry"]), PIPE_DETAIL))]
        out.append({"name": p["PipelineName"], "sketch": p["RouteAccuracy"].startswith("very low"), "lines": lines})
    return out


def _points(line: LineString) -> list[list[float]]:
    return [[round(x, 3), round(y, 3)] for x, y, *_ in line.coords]


if __name__ == "__main__":
    write(OUT / "price-zones.json", price_zones())
    write(OUT / "pipelines.json", pipelines())
