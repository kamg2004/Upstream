"""Eurostat: who the LNG came from, and what energy each country runs on."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterator

from web import get_json

API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
LNG_MONTHLY = f"{API}/nrg_ti_gasm?format=JSON&siec=G3200&unit=MIO_M3&sinceTimePeriod=2024-01"
LNG_YEARLY = f"{API}/nrg_ti_gas?format=JSON&siec=G3200&unit=MIO_M3&time=2024"
POWER = f"{API}/nrg_cb_pem?format=JSON&unit=GWH&sinceTimePeriod={{since}}"

# nrg_bal_s has no split between wind, solar, hydro and biomass, so the balance comes from nrg_bal_c.
FORMS = {
    "gas": ["G3000"],
    "oil": ["O4000XBIO"],
    "coal": ["C0000X0350-0370", "C0350-0370", "P1000", "S2000"],
    "nuclear": ["N900H"],
    "wind": ["RA300"],
    "solar": ["RA410", "RA420"],
    "hydro": ["RA100"],
    "biomass": ["BIOE"],
}
BALANCE = f"{API}/nrg_bal_c?format=JSON&nrg_bal=GAE&unit=GWH" + "".join(
    f"&siec={code}" for code in ["TOTAL", "E7000", *(c for codes in FORMS.values() for c in codes)]
)
# Power generation by fuel. Combustible renewables are wood, biogas and the like.
POWER_FORMS = {
    "G3000": "gas", "O4000XBIO": "oil", "C0000": "coal", "N9000": "nuclear", "RA300": "wind",
    "RA400": "solar", "RA100": "hydro", "CF_R": "biomass",
}  # fmt: skip

CODES = {"EL": "GR"}
AGGREGATES = {"EU27_2020", "EA21", "EA20", "EA19"}
UNNAMED = {"NSP", "EX_SU_OTH", "EUR_OTH", "AFR_OTH", "AME_OTH", "ASI_NME_OTH", "ASI_OTH"}
UNUSABLE, DOUBTFUL = 0.25, 0.10


def cells(cube: dict) -> Iterator[tuple[dict[str, str], float]]:
    """Every filled cell of a JSON-stat answer, with its codes."""
    names, sizes = cube["id"], cube["size"]
    codes = []
    for name in names:
        index = cube["dimension"][name]["category"]["index"]
        codes.append(sorted(index, key=index.get))
    for position, value in cube["value"].items():
        rest, found = int(position), []
        for size, options in zip(reversed(sizes), reversed(codes)):
            rest, here = divmod(rest, size)
            found.append(options[here])
        yield dict(zip(names, reversed(found))), value


def fetch_lng() -> dict:
    """{"countries": who supplies each country now, "history": Belgium and Italy per month}"""
    monthly = get_json(LNG_MONTHLY)
    return {
        "countries": lng_suppliers(monthly, get_json(LNG_YEARLY)),
        "history": {geo: lng_history(monthly, geo) for geo in ("BE", "IT")},
    }


def lng_suppliers(monthly: dict, yearly: dict) -> dict[str, dict]:
    """The newest month's LNG by producing country, and whether it can be trusted.

    The test: do the twelve months of 2024 name the same countries as the 2024
    yearly figures? The gap is the share of the LNG that would have to be moved
    from one country to another to make them agree.
    """
    names = monthly["dimension"]["partner"]["category"]["label"]
    by_month: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    by_year: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for c, v in cells(monthly):
        if v and c["partner"] != "TOTAL" and c["geo"] not in AGGREGATES:
            by_month[c["geo"]][c["time"]][c["partner"]] += v
    for c, v in cells(yearly):
        if v and c["partner"] != "TOTAL" and c["geo"] not in AGGREGATES:
            by_year[c["geo"]][c["partner"]] += v

    out = {}
    for geo, months in by_month.items():
        in_2024: dict[str, float] = defaultdict(float)
        for month, partners in months.items():
            if month.startswith("2024"):
                for partner, v in partners.items():
                    in_2024[partner] += v
        gap = distance(shares(in_2024), shares(by_year[geo])) if in_2024 and by_year[geo] else None
        newest = max(months)
        split: dict[str, float] = defaultdict(float)
        for partner, share in shares(months[newest]).items():
            split["Origin not reported" if partner in UNNAMED else names[partner]] += share
        out[CODES.get(geo, geo)] = {
            "month": newest,
            "gap": gap,
            "verdict": "unusable" if gap is None or gap > UNUSABLE else "doubtful" if gap > DOUBTFUL else "good",
            "split": dict(split),
        }
    return out


def lng_history(monthly: dict, geo: str) -> dict:
    """The share of every producing country in a country's LNG, month by month."""
    names = monthly["dimension"]["partner"]["category"]["label"]
    amounts: dict[str, dict[str, float]] = defaultdict(dict)
    for c, v in cells(monthly):
        if v and c["geo"] == geo and c["partner"] != "TOTAL":
            amounts[c["time"]][c["partner"]] = v
    months = sorted(amounts)
    split = {m: shares(amounts[m]) for m in months}
    partners = {p for m in months for p in amounts[m]}
    return {
        "months": months,
        "million_m3": [sum(amounts[m].values()) for m in months],
        "shares": {names[p]: [split[m].get(p, 0.0) for m in months] for p in sorted(partners)},
    }


def shares(amounts: dict[str, float]) -> dict[str, float]:
    total = sum(amounts.values())
    return {k: v / total for k, v in amounts.items()} if total else {}


def distance(a: dict[str, float], b: dict[str, float]) -> float:
    return sum(abs(a.get(k, 0) - b.get(k, 0)) for k in a.keys() | b.keys()) / 2


def fetch_balance() -> dict:
    return balance(get_json(BALANCE))


def balance(cube: dict) -> dict:
    """{"years": [...], "countries": {"BE": {"gas": [GWh per year], ..., "total": [...]}}}

    Gross available energy: everything a country used, sold abroad as bunker
    fuel, or lost on the way. A year without a total has no data at all.
    """
    form_of = {code: form for form, codes in FORMS.items() for code in codes} | {"TOTAL": "total", "E7000": "imports"}
    years = sorted(cube["dimension"]["time"]["category"]["index"])
    found: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    for c, v in cells(cube):
        if c["geo"] not in AGGREGATES:
            found[CODES.get(c["geo"], c["geo"])][form_of[c["siec"]]][c["time"]] += v
    countries = {}
    for geo, forms in found.items():
        known = {y for y, v in forms["total"].items() if v}
        if not known:
            continue
        rows = {f: [forms[f].get(y, 0.0) if y in known else None for y in years] for f in [*FORMS, "imports", "total"]}
        rows["other"] = [
            None if total is None else total - sum(rows[f][i] for f in [*FORMS, "imports"])
            for i, total in enumerate(rows["total"])
        ]
        rows["latest"] = max(i for i, total in enumerate(rows["total"]) if total)  # some report later than others
        countries[geo] = rows
        # Shares are of the total, so a country that sells more power than it buys ends above 100%.
        rows["shares"] = {
            f: [None if not t else v / t for v, t in zip(rows[f], rows["total"])] for f in [*FORMS, "other", "imports"]
        }
    return {"years": [int(y) for y in years], "forms": [*FORMS, "other", "imports"], "countries": countries}


def fetch_power(since: str) -> dict[str, dict]:
    return power(get_json(POWER.format(since=since)))


def power(cube: dict) -> dict[str, dict]:
    """The newest month of power generation that has figures, per country."""
    found: dict[str, dict[str, dict[str, float]]] = defaultdict(lambda: defaultdict(dict))
    for c, v in cells(cube):
        if c["geo"] not in AGGREGATES:
            found[CODES.get(c["geo"], c["geo"])][c["time"]][c["siec"]] = v
    out = {}
    for geo, months in found.items():
        filled = [m for m, fuels in months.items() if fuels.get("TOTAL")]
        if not filled:
            continue
        fuels = months[max(filled)]
        forms = {form: max(fuels.get(code) or 0.0, 0.0) for code, form in POWER_FORMS.items()}
        forms["other"] = max(fuels["TOTAL"] - sum(forms.values()), 0.0)
        total = sum(forms.values())
        out[geo] = {"month": max(filled), "total": total, "forms": forms, "shares": shares(forms)}
    return out
