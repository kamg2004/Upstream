"""A Belgian kWh: the kind of power plant it came from, and the gas behind the gas-fired part."""

from __future__ import annotations

import elia
from publish import NAMES, PLACES

LABELS = {
    "gas": "Gas", "oil": "Oil", "nuclear": "Nuclear", "wind": "Wind", "solar": "Solar", "hydro": "Hydro",
    "biomass": "Biomass", "stored": "Batteries and pumped storage", "other": "Waste and other",
}  # fmt: skip
# Where the main power line to each neighbour crosses the border.
ROUTES = {"NL": ["maastricht"], "FR": ["avelgem"], "LU": ["aubange"], "UK": ["brugge"], "DE": ["aachen"]}


def build(day: dict, gas_day: dict | None) -> dict:
    """`day` comes from elia.fetch, `gas_day` is what publish.build made of the same date."""
    date, total = day["date"], day["usedTotal"]
    rows = []
    for origin, gwh in sorted(day["used"].items(), key=lambda r: -r[1]):
        kind, _, country = origin.partition(":")
        row = {"gwh": gwh, "share": gwh / total, "prov": "used"}
        if country:
            row["label"] = f"Imported from {'the ' if country in ('NL', 'UK') else ''}{NAMES[country]}"
        else:
            row |= {"label": LABELS[kind], "form": kind}
        if row["share"] >= 0.0005:
            rows.append(row)

    gas_share = day["used"].get("gas", 0.0) / total
    behind = []
    if gas_day and gas_share:
        for o in gas_day["zones"]["BE"]["origins"]:
            behind.append({k: o[k] for k in ("label", "group", "suppliers") if k in o} | {
                "share": o["share"], "shareOfPower": o["share"] * gas_share, "gwh": o["share"] * gas_share * total, "prov": "behind",
            })  # fmt: skip
    borders = []
    for country in ROUTES:
        there, back = day["exports"].get(country, 0.0), day["imports"].get(country, 0.0)
        path = [_at("BE"), *map(_at, ROUTES[country]), _at(country)]
        for a, b, gwh, line in (("BE", country, there, path), (country, "BE", back, path[::-1])):
            if gwh >= 0.05:
                borders.append({"from": NAMES[a], "to": NAMES[b], "codes": [a, b], "gwh": gwh, "path": line, "prov": "borders"})

    source = {"source": "Elia Open Data", "date": date, "key": "elia"}
    return {
        "date": date,
        "provenance": {
            "borders": source | {"kind": "measured", "url": elia.url(elia.BORDERS, date), "note": "Physical flow, added up from Elia's readings every quarter of an hour. Power often flows both ways across a border in one day."},
            "used": source | {"kind": "calculated", "url": elia.url(elia.GENERATION, date), "note": "Calculated by Upstream from Elia's generation and border readings, assuming that power mixes evenly within Belgium in every quarter of an hour."},
            "behind": source | {"kind": "calculated", "url": elia.url(elia.GENERATION, date), "note": "The gas-fired share of the power, times the origins of Belgium's gas on the same date from ENTSOG. The gas day runs from 6:00 to 6:00, the power day from midnight to midnight."},
        },
        "total": {"gwh": total, "prov": "used"},
        "rows": rows,
        "gasShare": gas_share,
        "behind": sorted(behind, key=lambda r: -r["share"]),
        "borders": sorted(borders, key=lambda b: -b["gwh"]),
    }  # fmt: skip


def _at(place: str) -> list[float]:
    return [PLACES[place]["lon"], PLACES[place]["lat"]]
