"""Write the JSON the site reads, one file per gas day.

    python pipeline/publish.py 2026-12-26 2026-12-22 2026-12-24

The first argument is the folder under data/raw, the rest are gas days.
--as-briefed keeps the readings that ENTSOG's feed counts twice.
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path

from duplicates import without_duplicates
from entsog import RAW, Reading, flows_url, load
from trace import Day, trace

OUT = Path(__file__).resolve().parents[1] / "site" / "public" / "data"
PLACES = json.loads((Path(__file__).parent / "places.json").read_text(encoding="utf-8"))

COUNTRIES = ["BE", "NL", "DE", "FR", "UK"]
ALIASES = {"LU": "BE"}  # rule 9
DRAWN = 0.005  # paths below this share of the inflow are left off the globe

NAMES = {
    "AT": "Austria", "BE": "Belgium", "BG": "Bulgaria", "CH": "Switzerland", "CZ": "Czechia",
    "DE": "Germany", "DK": "Denmark", "ES": "Spain", "FR": "France", "HR": "Croatia",
    "HU": "Hungary", "IE": "Ireland", "IT": "Italy", "LU": "Luxembourg", "NL": "Netherlands",
    "PL": "Poland", "PT": "Portugal", "RO": "Romania", "SI": "Slovenia", "SK": "Slovakia",
    "UK": "United Kingdom", "NO": "Norway", "DZ": "Algeria", "LY": "Libya", "RU": "Russia",
    "UA": "Ukraine", "AZ": "Azerbaijan", "TR": "Turkey",
}  # fmt: skip
FIELDS = {"BE": "Belgian", "NL": "Dutch", "DE": "German", "FR": "French", "UK": "UK", "IT": "Italian"}
STOP_GROUPS = {"NO": "norway", "DZ": "algeria", "LY": "libya", "AZ": "azerbaijan", "RU": "russia", "UA": "ukraine"}
USES = {"homes": "Homes and small firms", "industry": "Industry", "power": "Power plants", "storage": "Into storage"}

# Where a flow between two zones is drawn: the largest crossing on both days.
CROSSINGS = {
    ("UK", "BE"): ["bacton", "zeebrugge"], ("BE", "DE"): ["eynatten"], ("FR", "BE"): ["taisnieres"],
    ("NL", "DE"): ["bocholtz"], ("BE", "NL"): ["zelzate"], ("DE", "NL"): ["bunde"],
    ("FR", "DE"): ["obergailbach"], ("CH", "DE"): ["wallbach"], ("FR", "CH"): ["oltingue"],
}  # fmt: skip
NORWEGIAN_LANDING = {"BE": "zeebrugge", "FR": "dunkirk", "DE": "dornum", "NL": "emden", "UK": "easington"}


def group_of(origin: str) -> str:
    return STOP_GROUPS.get(origin) or origin.split(":")[0]


def origin_rows(day: Day, zone: str) -> list[dict]:
    mix = day.mixes[zone]
    rows: dict[str, dict[str, float]] = defaultdict(dict)  # row label -> where -> share
    groups = {}
    for origin, share in mix.shares.items():
        kind, _, where = origin.partition(":")
        if kind == "fields":
            label = "Own fields" if where == zone else f"{FIELDS.get(where, NAMES.get(where, where))} fields"
        else:
            label = {"lng": "LNG", "storage": "Storage"}.get(kind) or NAMES[kind]
        rows[label][where] = share
        groups[label] = group_of(origin)

    out, small = [], 0.0
    for label, places in sorted(rows.items(), key=lambda r: -sum(r[1].values())):
        share = sum(places.values())
        if share < 0.0005:
            small += share
            continue
        row = {"label": label, "group": groups[label], "share": share, "gwh": share * mix.inflow, "prov": "origins"}
        if groups[label] in ("lng", "storage"):
            verb = "landed in" if groups[label] == "lng" else "drawn in"
            listed = sorted(((s, w) for w, s in places.items() if s >= 0.0005), reverse=True)
            row["detail"] = f"{verb} " + ", ".join(f"{NAMES[w]} {100 * s:.1f}%" for s, w in listed)
        out.append(row)
    if small >= 0.0005:
        out.append({"label": "Smaller origins", "share": small, "gwh": small * mix.inflow, "prov": "origins"})
    if mix.unexplained >= 0.0005:
        out.append({"label": "Unexplained", "group": "unexplained", "share": mix.unexplained, "gwh": mix.unexplained * mix.inflow, "prov": "origins"})
    return out


def terminals(readings: list[Reading], zone: str) -> dict[str, float]:
    out: dict[str, float] = defaultdict(float)
    for r in readings:
        if r.country == zone and r.direction == "entry" and "LNG Entry point" in r.kind and r.gwh:
            out[r.point] += r.gwh
    return dict(sorted(out.items(), key=lambda t: -t[1]))


def entry_rows(day: Day, zone: str, readings: list[Reading]) -> list[dict]:
    rows = []
    for source, gwh in day.entries[zone].items():
        row = {"gwh": gwh, "share": gwh / day.inflow(zone), "prov": "meters"}
        if source == "lng":
            sites = terminals(readings, zone)
            if len(sites) == 1:
                row |= {"label": f"LNG at {PLACES[next(iter(sites))]['name']}"}
            else:
                listed = ", ".join(f"{PLACES[p]['name']} {v:.1f}" for p, v in sites.items())
                row |= {"label": "LNG terminals", "detail": listed}
            row["group"] = "lng"
        elif source == "storage":
            row |= {"label": "Out of storage", "group": "storage"}
        elif source == "fields":
            row |= {"label": "Own fields", "group": "fields"}
        else:
            row["label"] = f"{NAMES[source]} pipeline"
            if source in STOP_GROUPS:
                row["group"] = STOP_GROUPS[source]
        rows.append(row)
    return _largest_first(rows)


def exit_rows(day: Day, zone: str) -> list[dict]:
    return _largest_first(
        {"label": USES.get(to) or NAMES[to], "gwh": gwh, "share": gwh / day.inflow(zone), "prov": "meters"}
        for to, gwh in day.exits[zone].items()
    )


def _largest_first(rows) -> list[dict]:
    return sorted((r for r in rows if r["gwh"] >= 0.05), key=lambda r: -r["gwh"])


def trail_of(day: Day, zone: str, readings: list[Reading]) -> dict:
    trail, inflow = day.trail(zone), day.inflow(zone)
    legs, ends = [], []

    def at(place: str) -> list[float]:
        return [PLACES[place]["lon"], PLACES[place]["lat"]]

    for (a, b), share in trail.flows.items():
        if share < DRAWN:
            continue
        by: dict[str, float] = defaultdict(float)
        for origin, part in day.mixes[a].shares.items():
            by[group_of(origin)] += part * share * inflow
        if day.mixes[a].unexplained >= 0.0005:
            by["unexplained"] = day.mixes[a].unexplained * share * inflow
        by = {g: v for g, v in by.items() if v >= 0.001 * inflow}
        legs.append({"from": a, "to": b, "path": [at(a), *map(at, CROSSINGS[a, b]), at(b)], "by": by})

    norway = 0.0
    for (b, origin), share in trail.sources.items():
        if share < DRAWN:
            continue
        gwh, group = share * inflow, group_of(origin)
        if origin == "NO":
            norway += gwh
            legs.append({"from": "NO", "to": b, "path": [at("draupner"), at(NORWEGIAN_LANDING[b]), at(b)], "by": {group: gwh}})
        elif group == "lng":
            sites = terminals(readings, b)
            for point, landed in sites.items():
                part = gwh * landed / sum(sites.values())
                legs.append({"from": point, "to": b, "path": [at(point), at(b)], "by": {group: part}})
                ends.append({"label": "LNG", "group": group, "at": at(point), "gwh": part})
        elif group in ("storage", "fields"):
            lon, lat = at(b)
            side = -0.45 if group == "storage" else 0.45  # next to each other, both at the centre
            ends.append({"label": "Storage" if group == "storage" else "Fields", "group": group, "at": [lon + side, lat], "gwh": gwh})
        else:
            raise ValueError(f"no position to draw {origin} from, entering {b}")
    if norway:
        ends.append({"label": "Norway", "group": "norway", "at": at("draupner"), "gwh": norway})
    return {"legs": legs, "ends": ends}


def notes_for(day: Day, zone: str, repeated: float, readings: list[Reading]) -> list[str]:
    into, out, name = day.inflow(zone), day.outflow(zone), NAMES[zone]
    name = f"the {name}" if zone in ("NL", "UK") else name
    notes = []
    if day.status(zone) == "source missing":
        notes.append(f"Incomplete: {out - into:,.0f} GWh more left {name} than came in, so a source is missing from the feed.")
    if day.status(zone) == "consumption missing":
        notes.append(f"Only {out:,.0f} of the {into:,.0f} GWh is reported as going somewhere, because much of the consumption isn't in the feed. The origins still hold, but the destinations are incomplete.")
    if repeated >= 0.05:
        notes.append(f"ENTSOG lists some gas entering {name} more than once. {repeated:,.1f} GWh of repeats is left out here.")
    mukran = [r.gwh for r in readings if zone == "DE" and r.point == "LNG-00079" and r.direction == "entry" and r.gwh]
    if len(mukran) == 2:
        notes.append(f"Two operators each report LNG at Mukran ({mukran[0]:,.1f} and {mukran[1]:,.1f} GWh). Both are counted, but it may be the same gas.")
    return notes


def build(raw: Path, date: str, as_briefed: bool) -> dict:
    everything = load(raw, date)
    readings = everything if as_briefed else without_duplicates(everything)
    day, full = trace(readings), trace(everything)
    used = [r for r in readings if r.gwh is not None]
    provisional = sum(r.provisional for r in used)
    source = {"source": "ENTSOG Transparency Platform", "url": flows_url(date), "date": date}
    return {
        "date": date,
        "retrieved": raw.name,
        "provenance": {
            "meters": source | {
                "kind": "measured",
                "note": f"Sum of the grid operators' meter readings for the gas day, 6:00 to 6:00. {provisional} of the {len(used)} readings behind this day are still provisional.",
            },
            "origins": source | {
                "kind": "calculated",
                "note": "Calculated by Upstream from the meter readings, assuming that gas mixes evenly within each country.",
            },
        },
        "aliases": ALIASES,
        "zones": {
            z: {
                "name": NAMES[z],
                "inflow": {"gwh": day.inflow(z), "prov": "meters"},
                "notes": notes_for(day, z, full.inflow(z) - day.inflow(z), readings),
                "origins": origin_rows(day, z),
                "entries": entry_rows(day, z, readings),
                "exits": exit_rows(day, z),
                "trail": trail_of(day, z, readings),
            }
            for z in COUNTRIES
        },
    }  # fmt: skip


def main() -> None:
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("raw")
    args.add_argument("days", nargs="+")
    args.add_argument("--as-briefed", action="store_true")
    a = args.parse_args()
    (OUT / "origins").mkdir(parents=True, exist_ok=True)
    for date in a.days:
        _write(OUT / "origins" / f"{date}.json", build(RAW / a.raw, date, a.as_briefed))
    _write(OUT / "index.json", {"days": sorted(a.days), "countries": COUNTRIES})


def _write(path: Path, data: dict) -> None:
    rounded = json.loads(json.dumps(data), parse_float=lambda x: round(float(x), 5))
    path.write_text(json.dumps(rounded, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
