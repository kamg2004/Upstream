"""CEPII BACI: which country sold how much oil, LNG and coal to which, per year.

BACI reconciles what both sides of a trade told their customs. The download is
800 MB, once a year, so its energy rows are kept in data/manual. After a new
release: python pipeline/baci.py BACI_HS17_V202601.zip
"""

from __future__ import annotations

import csv
import gzip
import io
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

import countries

FILE = Path(__file__).resolve().parents[1] / "data" / "manual" / "baci_energy.csv.gz"
PAGE = "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37"
RELEASE = "2026-01"
# Pipeline gas (271121) stays out: BACI's tonnes for it are far too low where customs count in
# cubic metres, such as between Canada, the US and Mexico. Power (271600) has no quantities at all.
PRODUCTS = {"270900": "oil", "271111": "lng", "270111": "coal", "270112": "coal", "270119": "coal", "270210": "coal"}
GOODS = ["oil", "lng", "coal"]
DRAWN = 120  # the largest flows, for the whole globe; more lines would hide each other
LISTED = 0.1  # million tonnes; smaller flows are only added up
# CEPII follows the UN, whose "Other Asia, not elsewhere specified" is in practice Taiwan.
CODES = {"S19": "TWN"}

# How far a flow's price per tonne may lie from the year's median before its tonnes are not believed.
# Coal is really that much cheaper in some places, so its limit is wider.
BELIEVED = {"oil": 3, "lng": 3, "coal": 8}
# EIA's export totals confirm Kazakhstan's tonnes: its coal, sold by rail to its neighbours, is that cheap.
CHEAP = {("coal", "KAZ")}

# Gas that customs filed as LNG but that can't be: the seller has no terminal to load a ship
# (Global Energy Monitor's list of October 2026), or the gas is known to arrive by pipeline.
NOT_LNG = {
    ("IRN", None): "Iran has no LNG export terminal; its gas goes to its neighbours by pipeline.",
    ("ISR", None): "Israel has no LNG export terminal; its gas goes to Egypt and Jordan by pipeline.",
    ("SAU", None): "Saudi Arabia has no LNG export terminal.",
    ("MOZ", "ZAF"): "Mozambique's gas reaches South Africa through the pipeline from Temane to Secunda.",
}


def extract(archive: Path) -> None:
    """Keeps the energy rows of every year as they are, with the country codes spelled out."""
    with zipfile.ZipFile(archive) as z, gzip.open(FILE, "wt", encoding="utf-8", newline="") as out:
        names = z.namelist()
        with z.open(next(n for n in names if n.startswith("country_codes"))) as f:
            iso = {r["country_code"]: r["country_iso3"] for r in csv.DictReader(io.TextIOWrapper(f, "utf-8"))}
        to = csv.writer(out)
        to.writerow(["year", "exporter", "importer", "product", "value_1000_usd", "tonnes"])
        for name in sorted(n for n in names if n.startswith("BACI_")):
            with z.open(name) as f:
                for line in f:
                    t, i, j, k, v, q = line.decode().rstrip("\r\n").split(",")
                    if k.strip('"') in PRODUCTS:
                        to.writerow([t, iso[i], iso[j], k.strip('"'), v.strip(), q.strip()])


def rows() -> list[dict]:
    with gzip.open(FILE, "rt", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def flows(raw: list[dict]) -> dict[int, dict[str, dict[tuple[str, str], tuple[float, bool]]]]:
    """{year: {"oil": {("SA", "CN"): (million tonnes, worked out from the value)}}}"""
    code = {c["iso3"]: k for k, c in countries.load().items()}
    sums: dict[tuple, list] = defaultdict(lambda: [0.0, 0.0])
    for r in raw:
        kind, a, b = PRODUCTS[r["product"]], r["exporter"], r["importer"]
        if kind == "lng" and ((a, None) in NOT_LNG or (a, b) in NOT_LNG):
            continue
        cell = sums[int(r["year"]), kind, a, b]
        cell[0] += _number(r["tonnes"])
        cell[1] += 1000 * float(r["value_1000_usd"])
    prices: dict[tuple, list] = defaultdict(list)
    for (year, kind, _, _), (tonnes, dollars) in sums.items():
        if tonnes:
            prices[year, kind].append((dollars / tonnes, dollars))
    usual = {k: _median(v) for k, v in prices.items()}

    out: dict[int, dict] = defaultdict(lambda: {g: {} for g in GOODS})
    for (year, kind, a, b), (tonnes, dollars) in sums.items():
        start, end = code.get(CODES.get(a, a)), code.get(CODES.get(b, b))
        if not start or not end or start == end:
            continue
        off = dollars / tonnes / usual[year, kind] if tonnes else 0
        wrong = not 1 / BELIEVED[kind] < off < BELIEVED[kind] and (kind, a) not in CHEAP
        out[year][kind][start, end] = ((dollars / usual[year, kind] if wrong else tonnes) / 1e6, wrong)
    return dict(out)


def year_file(year: int, goods: dict) -> dict:
    """What the site draws for one year. Volumes are million tonnes."""
    page = {}
    for kind, found in goods.items():
        big = sorted(((a, b, mt, wrong) for (a, b), (mt, wrong) in found.items() if mt >= LISTED), key=lambda r: -r[2])
        places: dict[str, dict] = defaultdict(lambda: {"in": 0.0, "out": 0.0, "inRest": 0.0, "outRest": 0.0})
        for (a, b), (mt, _) in found.items():
            places[a]["out"] += mt
            places[b]["in"] += mt
            if mt < LISTED:
                places[a]["outRest"] += mt
                places[b]["inRest"] += mt
        total = sum(mt for mt, _ in found.values())
        page[kind] = {
            "total": total,
            "drawn": min(DRAWN, len(big)),
            "drawnShare": sum(r[2] for r in big[:DRAWN]) / total,
            "flows": [[a, b, mt, int(wrong)] for a, b, mt, wrong in big],
            "places": dict(places),
        }
    source = {"source": "CEPII, BACI", "url": PAGE, "date": str(year), "key": "baci"}
    note = "From the customs declarations of both countries, reconciled by CEPII. Release of January 2026."
    return {
        "year": year,
        "provenance": {
            "flow": source | {"kind": "reported", "note": note},
            "total": source | {"kind": "calculated", "note": "Added up by Upstream. " + note},
            "worked": source | {"kind": "calculated", "note": "The declared tonnes don't fit the declared value, so these tonnes are the value divided by the world's median price per tonne that year."},
        },
        "goods": page,
    }  # fmt: skip


def totals(all_years: dict[int, dict]) -> dict:
    """Imports and exports per country through the years, for the charts and the list of countries."""
    years = sorted(all_years)
    out: dict[str, dict] = {g: defaultdict(lambda: {"in": [0.0] * len(years), "out": [0.0] * len(years)}) for g in GOODS}
    for n, year in enumerate(years):
        for kind, found in all_years[year].items():
            for (a, b), (mt, _) in found.items():
                out[kind][a]["out"][n] += mt
                out[kind][b]["in"][n] += mt
                out[kind]["world"]["out"][n] += mt
                out[kind]["world"]["in"][n] += mt
    keep = {g: {c: v for c, v in places.items() if max(v["in"] + v["out"]) >= LISTED} for g, places in out.items()}
    source = {"source": "CEPII, BACI", "url": PAGE, "date": str(years[-1]), "key": "baci", "kind": "calculated"}
    return {"years": years, "provenance": source | {"note": "Yearly totals of the reconciled customs figures, added up by Upstream."}, "goods": keep}


def _number(text: str) -> float:
    return float(text) if text not in ("", "NA") else 0.0


def _median(pairs: list[tuple[float, float]]) -> float:
    """The price at which half of the money was spent below it."""
    pairs.sort()
    half, so_far = sum(w for _, w in pairs) / 2, 0.0
    for price, weight in pairs:
        so_far += weight
        if so_far >= half:
            return price
    raise ValueError("no prices")


if __name__ == "__main__":
    extract(Path(sys.argv[1]))
    print(FILE, len(rows()), "rows")
