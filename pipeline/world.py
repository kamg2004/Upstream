"""What every country runs on: energy from the US Energy Information Administration, power from Ember.

Both are yearly. EIA counts wind, solar and hydro as the power they make, like Eurostat does,
but leaves out the wood and dung that homes burn, which is much of the energy in poorer countries.
"""

from __future__ import annotations

import csv
import io
import json
import urllib.request
import zipfile
from collections import defaultdict
from collections.abc import Iterable

import countries
from eurostat import shares
from web import get

EIA = "https://www.eia.gov/opendata/bulk/INTL.zip"
EIA_PAGE = "https://www.eia.gov/international/data/world"
EMBER = "https://files.ember-energy.org/public-downloads/generation/outputs/release_generation_yearly_global.csv"
EMBER_PAGE = "https://ember-energy.org/data/yearly-electricity-data/"
FIRST = 1990  # as in Eurostat's balances
# EIA's server turns away names it doesn't know, but takes Python's own, which is what is asking.
PLAIN = {"User-Agent": f"Python-urllib/{urllib.request.__version__}"}
GWH = 293_071.07  # in a quadrillion Btu

# product-activity of EIA's yearly series, in quadrillion Btu
SERIES = {
    "44-2": "total", "4411-2": "coal", "4413-2": "gas", "4415-2": "oil", "4417-2": "nuclear",
    "33-12": "hydro", "37-12": "wind", "116-12": "solar", "38-12": "biomass",
}  # fmt: skip
FORMS = ["gas", "oil", "coal", "nuclear", "wind", "solar", "hydro", "biomass"]
COAL = {"7-3": "in", "7-4": "out"}  # imports and exports, in thousand tonnes
POWER = {
    "Gas": "gas", "Coal": "coal", "Nuclear": "nuclear", "Wind": "wind", "Solar": "solar", "Hydro": "hydro",
    "Bioenergy": "biomass", "Other renewables": "other", "Other fossil": "oil",
}  # fmt: skip
# States that split up, by the part of the world they were in. The Soviet Union was in two.
FORMER = {"YUG": "all", "SCG": "all", "CSK": "all", "DDR": "all"}
SPLIT_UNTIL = 1991


def fetch() -> dict:
    with zipfile.ZipFile(io.BytesIO(get(EIA, PLAIN, patience=120))) as z, z.open("INTL.txt") as lines:
        found = build(lines)
    made = power(csv.DictReader(io.StringIO(get(EMBER, patience=120).decode("utf-8-sig"))))
    for code, country in found["countries"].items():
        country["power"] = made.get(code)
    return found


def read_eia(lines: Iterable[bytes]) -> tuple[dict, dict]:
    """The series this module uses: {(place, form): {year: GWh}} and {(place, in or out): {year: Mt}}"""
    energy, coal = {}, {}
    for line in lines:
        if b'"INTL.' not in line[:20]:  # the file ends with its table of contents
            continue
        head = line.split(b'"', 4)[3].decode().split(".")
        if head[-1] != "A":
            continue
        ids = head[1].split("-")
        if len(ids) != 4:
            continue
        product, activity, place, unit = ids
        place = "XKX" if place == "XKS" else place  # Kosovo has no official code
        key = f"{product}-{activity}"
        if unit == "QBTU" and key in SERIES:
            energy[place, SERIES[key]] = _values(json.loads(line), GWH)
        elif unit == "MT" and key in COAL:
            coal[place, COAL[key]] = _values(json.loads(line), 0.001)
    return energy, coal


def _values(series: dict, factor: float) -> dict[int, float]:
    return {int(y): float(v) * factor for y, v in series["data"] if isinstance(v, (int, float))}


def build(lines: Iterable[bytes]) -> dict:
    energy, coal = read_eia(lines)
    last = max(y for (_, form), v in energy.items() if form == "total" for y in v)
    years = list(range(FIRST, last + 1))
    known = countries.load()
    out, by_region = {}, defaultdict(list)
    for code, c in known.items():
        rows = _rows({f: energy.get((c["iso3"], f), {}) for f in [*FORMS, "total"]}, years)
        if rows:
            out[code] = rows | {"name": c["name"], "at": c["at"]}
            by_region[c["region"]].append(c["iso3"])
    for iso3, region in FORMER.items():
        by_region[region].append(iso3)
    out["world"] = _rows({f: energy.get(("WORL", f), {}) for f in [*FORMS, "total"]}, years)
    for region, members in by_region.items():
        added: dict[str, dict[int, float]] = {f: defaultdict(float) for f in [*FORMS, "total"]}
        for form, sums in added.items():
            for iso3 in members:
                for year, v in energy.get((iso3, form), {}).items():
                    if region not in ("all", "asia") or year > SPLIT_UNTIL:
                        sums[year] += v
        out[region] = _rows(added, years)
    for region in countries.REGIONS:
        out[region] |= {"name": countries.REGIONS[region], "at": None}
    trade = {
        code: {way: [coal.get((c["iso3"], way), {}).get(y) for y in years] for way in ("in", "out")}
        for code, c in known.items() if any((c["iso3"], way) in coal for way in ("in", "out"))
    }  # fmt: skip
    return {"years": years, "forms": [*FORMS, "other"], "countries": out, "coalTrade": trade}


def _rows(found: dict[str, dict[int, float]], years: list[int]) -> dict | None:
    total = [found["total"].get(y) or None for y in years]
    if not any(total):
        return None
    rows = {f: [None if t is None else found[f].get(y, 0.0) for y, t in zip(years, total)] for f in FORMS}
    # EIA's "renewables and other" minus the forms above: geothermal heat, and power bought minus power sold.
    rows["other"] = [None if t is None else t - sum(rows[f][i] for f in FORMS) for i, t in enumerate(total)]
    return rows | {
        "total": total,
        "latest": max(i for i, t in enumerate(total) if t),
        "shares": {f: [None if t is None else v / t for v, t in zip(values, total)] for f, values in rows.items()},
    }


def power(table: Iterable[dict]) -> dict[str, dict]:
    """The newest year of power generation, per country and for the world."""
    code = {c["iso3"]: k for k, c in countries.load().items()}
    found: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(dict))
    for r in table:
        place = "world" if r["Area"] == "World" else code.get(r["ISO 3 code"])
        if place and r["Generation (TWh)"] and r["Electricity source"] in (*POWER, "Total generation"):
            found[place][r["Year"]][r["Electricity source"]] = 1000 * float(r["Generation (TWh)"])
    out = {}
    for place, by_year in found.items():
        filled = [y for y, made in by_year.items() if made.get("Total generation")]
        if not filled:
            continue
        made = by_year[max(filled)]
        forms = {form: max(made.get(name, 0.0), 0.0) for name, form in POWER.items()}
        out[place] = {"month": max(filled), "total": made["Total generation"], "forms": forms, "shares": shares(forms)}
    return out
