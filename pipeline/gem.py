"""Global Energy Monitor: every power plant, with the years it opened and closed."""

from __future__ import annotations

import csv
import gzip
from collections import defaultdict
from pathlib import Path

MANUAL = Path(__file__).resolve().parents[1] / "data" / "manual"
PAGE = "https://globalenergymonitor.org/projects/global-integrated-power-tracker/"
FORMS = {
    "utility-scale solar": "solar", "wind": "wind", "coal": "coal", "hydropower": "hydro",
    "bioenergy": "biomass", "nuclear": "nuclear", "geothermal": "other",
}  # fmt: skip
FUELS = {"fossil gas": "gas", "fossil liquids": "oil", "industrial by-product": "other"}
BUILT = {"operating", "mothballed", "retired"}  # every other status is a plan
ORDER = ["hydro", "gas", "wind", "solar", "nuclear", "biomass", "oil", "coal", "other"]
FIRST_YEAR = 1950
CODES = {
    "Albania": "AL", "Austria": "AT", "Belarus": "BY", "Belgium": "BE", "Bosnia and Herzegovina": "BA",
    "Bulgaria": "BG", "Croatia": "HR", "Czech Republic": "CZ", "Denmark": "DK", "Estonia": "EE",
    "Finland": "FI", "France": "FR", "Germany": "DE", "Greece": "GR", "Hungary": "HU", "Iceland": "IS",
    "Ireland": "IE", "Italy": "IT", "Kosovo": "XK", "Latvia": "LV", "Lithuania": "LT", "Luxembourg": "LU",
    "Malta": "MT", "Moldova": "MD", "Montenegro": "ME", "Netherlands": "NL", "North Macedonia": "MK",
    "Norway": "NO", "Poland": "PL", "Portugal": "PT", "Romania": "RO", "Russia": "RU", "Serbia": "RS",
    "Slovakia": "SK", "Slovenia": "SI", "Spain": "ES", "Sweden": "SE", "Switzerland": "CH",
    "Ukraine": "UA", "United Kingdom": "UK",
}  # fmt: skip


def units() -> list[dict]:
    """The units in Europe that were really built, with the corrections applied."""
    with open(MANUAL / "corrections.csv", encoding="utf-8", newline="") as file:
        fixes = {r["GEM unit/phase ID"]: r for r in csv.DictReader(file)}
    out = []
    with gzip.open(MANUAL / "gem_power_plants.csv.gz", "rt", encoding="utf-8", newline="") as file:
        for r in csv.DictReader(file):
            if r["Region"] != "Europe":
                continue
            r |= {k: v for k, v in fixes.get(r["GEM unit/phase ID"], {}).items() if k in ("Status", "Retired year")}
            if r["Status"] not in BUILT or not r["Capacity (MW)"]:
                continue
            closed = r["Status"] == "retired"
            out.append({
                "name": r["Plant / Project name"],
                "country": CODES.get(r["Country/area"], r["Country/area"]),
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
    """GW in place at the end of each year, and what opened and closed in it."""
    years = range(FIRST_YEAR, last_year + 1)
    empty = lambda: {f: [0.0] * len(years) for f in ORDER}  # noqa: E731
    found: dict[str, dict] = defaultdict(
        lambda: {"gw": empty(), "opened": [0.0] * len(years), "closed": [0.0] * len(years), "noStart": 0.0, "noEnd": 0.0}
    )
    for u in all_units:
        for place in ("all", u["country"]):
            here, gw = found[place], u["mw"] / 1000
            if not u["start"]:
                here["noStart"] += 0 if u["closed"] else gw
                continue
            if u["closed"] and not u["end"]:
                here["noEnd"] += gw
                continue
            for i, year in enumerate(years):
                if u["start"] <= year and (u["end"] is None or u["end"] > year):
                    here["gw"][u["form"]][i] += gw
                if u["start"] == year:
                    here["opened"][i] += gw
                if u["end"] == year:
                    here["closed"][i] += gw
    for here in found.values():
        here["total"] = [sum(here["gw"][f][i] for f in ORDER) for i in range(len(years))]
    return {"years": list(years), "forms": ORDER, "places": dict(found)}
