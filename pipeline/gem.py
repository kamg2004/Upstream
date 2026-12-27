"""Global Energy Monitor: every power plant, with the years it opened and closed."""

from __future__ import annotations

import csv
import gzip
from collections import defaultdict
from itertools import accumulate
from pathlib import Path

import countries

COUNTRIES = countries.load()
MANUAL = Path(__file__).resolve().parents[1] / "data" / "manual"
PAGE = "https://globalenergymonitor.org/projects/global-integrated-power-tracker/"
FORMS = {
    "utility-scale solar": "solar", "wind": "wind", "coal": "coal", "hydropower": "hydro",
    "bioenergy": "biomass", "nuclear": "nuclear", "geothermal": "other",
}  # fmt: skip
FUELS = {"fossil gas": "gas", "fossil liquids": "oil", "industrial by-product": "other", "other": "other"}
BUILT = {"operating", "mothballed", "retired"}  # every other status is a plan
ORDER = ["hydro", "gas", "wind", "solar", "nuclear", "biomass", "oil", "coal", "other"]
FIRST_YEAR = 1950
# Names that differ from countries.json.
ALIASES = {
    "Czech Republic": "CZ", "Türkiye": "TR", "The Gambia": "GM", "Sao Tome and Principe": "ST", "Virgin Islands (U.S.)": "VI",
    "Åland Islands": "AX", "Bonaire, Sint Eustatius, and Saba": "BQ", "Saint Helena, Ascension, and Tristan da Cunha": "SH",
}  # fmt: skip


def units() -> list[dict]:
    """The units worldwide that were really built, with the corrections applied."""
    codes = {c["name"]: code for code, c in COUNTRIES.items()} | ALIASES
    with open(MANUAL / "corrections.csv", encoding="utf-8", newline="") as file:
        fixes = {r["GEM unit/phase ID"]: r for r in csv.DictReader(file)}
    out = []
    with gzip.open(MANUAL / "gem_power_plants.csv.gz", "rt", encoding="utf-8", newline="") as file:
        for r in csv.DictReader(file):
            r |= {k: v for k, v in fixes.get(r["GEM unit/phase ID"], {}).items() if k in ("Status", "Retired year")}
            if r["Status"] not in BUILT or not r["Capacity (MW)"]:
                continue
            closed = r["Status"] == "retired"
            out.append({
                "name": r["Plant / Project name"],
                "country": codes[r["Country/area"]],
                "form": FORMS.get(r["Type"]) or FUELS[r["Fuel (combustion only)"].split(":")[0]],
                "mw": float(r["Capacity (MW)"]),
                "at": (round(float(r["Longitude"]), 3), round(float(r["Latitude"]), 3)),
                "start": _year(r["Start year"]),
                "closed": closed,
                "end": _year(r["Retired year"]) if closed else None,  # otherwise it is only a plan
            })  # fmt: skip
    return out


def _year(text: str) -> int | None:
    return int(float(text)) if text else None


def plants(all_units: list[dict]) -> dict:
    """The plants to draw, as columns. Units that share a place, form and years are added up."""
    merged: dict[tuple, float] = defaultdict(float)
    for u in all_units:
        if u["start"] and (u["end"] or not u["closed"]):
            merged[u["at"], u["form"], u["start"], u["end"] or 0, u["name"], u["country"]] += u["mw"]
    rows = sorted(merged.items(), key=lambda r: -r[1])
    countries = sorted({k[5] for k in merged})
    return {
        "forms": ORDER,
        "countries": countries,
        "lon": [k[0][0] for k, _ in rows],
        "lat": [k[0][1] for k, _ in rows],
        "form": [ORDER.index(k[1]) for k, _ in rows],
        "start": [k[2] for k, _ in rows],
        "end": [k[3] for k, _ in rows],
        "country": [countries.index(k[5]) for k, _ in rows],
        "mw": [round(mw, 1) for _, mw in rows],
        "name": [k[4] for k, _ in rows],
    }


def capacity(all_units: list[dict], last_year: int) -> dict:
    """GW in place at the end of each year, and what opened and closed in it.

    Per country, per part of the world, and for the whole world. A form that a place never had is left out.
    """
    n = last_year - FIRST_YEAR + 1
    # First only the change in each year; adding those up gives what is in place.
    found: dict[str, dict] = defaultdict(
        lambda: {"gw": defaultdict(lambda: [0.0] * n), "opened": [0.0] * n, "closed": [0.0] * n, "noStart": 0.0, "noEnd": 0.0}
    )
    for u in all_units:
        gw = u["mw"] / 1000
        for place in ("world", COUNTRIES[u["country"]]["region"], u["country"]):
            here = found[place]
            if not u["start"]:
                here["noStart"] += 0 if u["closed"] else gw
                continue
            if u["closed"] and not u["end"]:
                here["noEnd"] += gw
                continue
            start, end = u["start"] - FIRST_YEAR, u["end"] - FIRST_YEAR if u["end"] else n
            if max(start, 0) < min(end, n):
                here["gw"][u["form"]][max(start, 0)] += gw
                if end < n:
                    here["gw"][u["form"]][end] -= gw
            if 0 <= start < n:
                here["opened"][start] += gw
            if 0 <= end < n:
                here["closed"][end] += gw
    for here in found.values():
        here["gw"] = {f: [max(v, 0.0) for v in accumulate(here["gw"][f])] for f in ORDER if f in here["gw"]}
        here["total"] = [sum(years) for years in zip(*here["gw"].values())] or [0.0] * n
    return {"years": list(range(FIRST_YEAR, last_year + 1)), "forms": ORDER, "places": dict(found)}
