"""Elia, the Belgian grid operator: power crossing the borders and generation by fuel.

And from those two, what kind of power plant a kWh used in Belgium came from.
"""

from __future__ import annotations

import urllib.parse
from collections import defaultdict
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from solver import solve_mix
from web import get_json

API = "https://opendata.elia.be/api/explore/v2.1/catalog/datasets"
BRUSSELS = ZoneInfo("Europe/Brussels")
BORDERS = "ods026"  # the same readings as ods160, which only holds the last day
GENERATION = "ods201"

COUNTRIES = {"France": "FR", "Netherlands": "NL", "Germany": "DE", "Luxembourg": "LU", "UnitedKingdom": "UK"}
FORMS = {
    "Fossil Gas": "gas", "Fossil Oil": "oil", "Nuclear": "nuclear", "Wind Onshore": "wind",
    "Wind Offshore": "wind", "Solar": "solar", "Hydro Run-of-river and poundage": "hydro",
    "Biomass": "biomass", "Hydro Pumped Storage": "stored", "Energy Storage": "stored",
    "Waste": "other", "Other": "other",
}  # fmt: skip
QUARTER = 0.25 / 1000  # MW for a quarter of an hour, in GWh


def url(dataset: str, day: str) -> str:
    start = datetime.combine(datetime.fromisoformat(day), time(), BRUSSELS)
    end = datetime.combine(start.date() + timedelta(days=1), time(), BRUSSELS)
    stamp = "%Y-%m-%dT%H:%M:%SZ"
    utc = ZoneInfo("UTC")
    where = f"datetime>=date'{start.astimezone(utc):{stamp}}' and datetime<date'{end.astimezone(utc):{stamp}}'"
    return f"{API}/{dataset}/exports/json?where={urllib.parse.quote(where)}"


def fetch(day: str) -> dict | None:
    return build(day, get_json(url(BORDERS, day)), get_json(url(GENERATION, day)))


def build(day: str, borders: list[dict], generation: list[dict]) -> dict | None:
    """The Belgian power day, or None while either half is incomplete."""
    made: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in generation:
        if r["generatedpower"] is not None:
            made[r["datetime"]][FORMS.get(r["fueltypeentsoe"], "other")] += max(r["generatedpower"], 0.0)
    crossing: dict[str, dict[str, float]] = defaultdict(dict)
    for r in borders:
        if r["datetime"] and r["controlarea"] and r["physicalflowatborder"] is not None:
            crossing[r["datetime"]][COUNTRIES[r["controlarea"].replace(" ", "")]] = r["physicalflowatborder"]
    quarters = sorted(t for t in made.keys() & crossing.keys() if len(crossing[t]) == len(COUNTRIES))
    if len(quarters) < 92:
        return None

    generated: dict[str, float] = defaultdict(float)
    imports: dict[str, float] = defaultdict(float)
    exports: dict[str, float] = defaultdict(float)
    used: dict[str, float] = defaultdict(float)
    for t in quarters:
        inflow = dict(made[t]) | {f"from:{c}": -mw for c, mw in crossing[t].items() if mw < 0}
        out = sum(mw for mw in crossing[t].values() if mw > 0)
        # Every quarter-hour mixes on its own: sun at noon doesn't light the evening.
        mix = solve_mix({"BE": inflow}, {})["BE"]
        for origin, share in mix.shares.items():
            used[origin] += share * (mix.inflow - out) * QUARTER
        for form, mw in made[t].items():
            generated[form] += mw * QUARTER
        for country, mw in crossing[t].items():
            (exports if mw > 0 else imports)[country] += abs(mw) * QUARTER

    return {
        "date": day,
        "generated": dict(generated),
        "imports": dict(imports),
        "exports": dict(exports),
        "used": dict(used),
        "usedTotal": sum(used.values()),
    }
