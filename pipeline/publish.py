"""Turn a traced gas day into what the site shows. run.py calls this for each day."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from corrections import corrected
from entsog import Reading, flows_url, load
from eurostat import LNG_MONTHLY
from trace import STOPS, TAP, TURKISH_GAS, Day, trace

OUT = Path(__file__).resolve().parents[1] / "site" / "public" / "data"
PLACES = json.loads((Path(__file__).parent / "places.json").read_text(encoding="utf-8"))

ALIASES = {"LU": "BE"}  # rule 9
NOT_COUNTRIES = {TAP, "SM"}  # San Marino is too small to open
DRAWN = 0.005  # paths below this share of the inflow are left off the globe

NAMES = {
    "AT": "Austria", "BE": "Belgium", "BG": "Bulgaria", "CH": "Switzerland", "CZ": "Czechia",
    "DE": "Germany", "DK": "Denmark", "EE": "Estonia", "ES": "Spain", "FI": "Finland",
    "FR": "France", "GR": "Greece", "HR": "Croatia", "HU": "Hungary", "IE": "Ireland",
    "IT": "Italy", "LT": "Lithuania", "LU": "Luxembourg", "LV": "Latvia", "MD": "Moldova",
    "MK": "North Macedonia", "NL": "Netherlands", "PL": "Poland", "PT": "Portugal",
    "RO": "Romania", "SE": "Sweden", "SI": "Slovenia", "SK": "Slovakia", "UK": "United Kingdom",
    "NO": "Norway", "DZ": "Algeria", "LY": "Libya", "RU": "Russia", "UA": "Ukraine",
    "AZ": "Azerbaijan", "TR": "Turkey", "MA": "Morocco", "RS": "Serbia", "SM": "San Marino",
    "BY": "Belarus", "TN": "Tunisia", TAP: "Trans Adriatic",
}  # fmt: skip
FIELDS = {
    "BE": "Belgian", "NL": "Dutch", "DE": "German", "FR": "French", "UK": "UK", "IT": "Italian",
    "AT": "Austrian", "HR": "Croatian", "HU": "Hungarian", "PL": "Polish", "RO": "Romanian",
    "ES": "Spanish", "DK": "Danish", "BG": "Bulgarian", "IE": "Irish",
}  # fmt: skip
STOP_GROUPS = {"NO": "norway", "DZ": "algeria", "LY": "libya", "AZ": "azerbaijan", "RU": "russia", "UA": "ukraine"}
USES = {"homes": "Homes and small firms", "industry": "Industry", "power": "Power plants", "storage": "Into storage"}

# Points a flow between two zones is drawn through. "A-B" also serves B to A.
CROSSINGS = {
    "UK-BE": ["bacton", "zeebrugge"], "UK-NL": ["bacton"], "BE-DE": ["eynatten"], "FR-BE": ["taisnieres"],
    "NL-DE": ["bocholtz"], "DE-NL": ["bunde"], "BE-NL": ["zelzate"], "FR-DE": ["obergailbach"],
    "CH-DE": ["wallbach"], "FR-CH": ["oltingue"], "CH-IT": ["formazza"], "DE-AT": ["wegscheid"],
    "AT-HU": ["mosonmagyarovar"], "IT-AT": ["tarvisio"], "AT-SI": ["cersak"], "SK-AT": ["marchegg"],
    "BG-GR": ["petrich"], "BG-RO": ["negru-voda"], "BG-MK": ["kyustendil"], "BG-RS": ["dimitrovgrad"],
    "DE-CZ": ["olbernhau"], "DK-PL": ["faxe"], "DK-DE": ["flensburg"], "EE-FI": ["paldiski", "inga"],
    "ES-FR": ["irun"], "ES-PT": ["badajoz"], "ES-MA": ["tarifa"], "UK-IE": ["moffat"],
    "HR-SI": ["rogatec"], "HR-HU": ["siklos"], "HU-RO": ["csanadpalota"], "HU-SK": ["balassagyarmat"],
    "HU-RS": ["roszke"], "HU-UA": ["berehove"], "LT-LV": ["joniskis"], "LT-PL": ["sejny"],
    "DE-PL": ["gorlitz"], "IT-SI": ["gorizia"], "RO-MD": ["ungheni"], "CZ-PL": ["cieszyn"], "RO-UA": ["isaccea"],
}  # fmt: skip

# The Trans Adriatic Pipeline isn't a country: it is drawn from the Turkish border on.
HUBS = {TAP: "feres"}
STOP_AT = {"NO": "draupner", "DZ": "hassi-rmel", "LY": "zuwarah", "AZ": "sangachal", "RU": "anapa", "UA": "UA"}
# Where gas from outside the trace arrives.
LANDINGS = {
    "NO-BE": "zeebrugge", "NO-FR": "dunkirk", "NO-DE": "dornum", "NO-NL": "emden", "NO-UK": "easington",
    "NO-DK": "varde", "DZ-ES": "almeria", "DZ-IT": "mazara", "LY-IT": "gela", "RU-BG": "malko-tarnovo",
    "RU-HU": "roszke", "RU-LT": "salcininkai", "UA-PL": "przemysl", "UA-SK": "kapusany", "UA-HU": "berehove",
}  # fmt: skip


def at(place: str) -> list[float]:
    place = PLACES[HUBS.get(place) or STOP_AT.get(place) or place]
    return [place["lon"], place["lat"]]


def route(a: str, b: str) -> list[list[float]]:
    """The line a flow is drawn along, straight where no crossing was looked up."""
    if a in STOP_AT and f"{a}-{b}" in LANDINGS:
        return [at(a), at(LANDINGS[f"{a}-{b}"]), at(b)]
    if a == TAP and b != "IT":
        return [at(a), at("komotini" if b == "BG" else "nea-mesimvria"), at(b)]
    if a == TAP:
        return [at(a), at("nea-mesimvria"), at("melendugno"), at(b)]
    there, back = CROSSINGS.get(f"{a}-{b}"), CROSSINGS.get(f"{b}-{a}", [])
    return [at(a), *map(at, there if there is not None else back[::-1]), at(b)]


def group_of(origin: str) -> str:
    return STOP_GROUPS.get(origin) or origin.split(":")[0]


def origin_rows(day: Day, zone: str, suppliers: dict) -> list[dict]:
    mix = day.mixes[zone]
    rows: dict[str, dict[str, float]] = defaultdict(dict)  # row label -> where -> share
    groups = {}
    for origin, share in mix.shares.items():
        kind, _, where = origin.partition(":")
        if kind == "fields":
            label = "Own fields" if where == zone else f"{FIELDS[where]} fields" if where in FIELDS else f"Fields in {NAMES[where]}"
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
            if groups[label] == "lng" and suppliers:
                row["suppliers"] = lng_suppliers(places, suppliers)
        out.append(row)
    if small >= 0.0005:
        out.append({"label": "Smaller origins", "share": small, "gwh": small * mix.inflow, "prov": "origins"})
    if mix.unexplained >= 0.0005:
        out.append({"label": "Unexplained", "group": "unexplained", "share": mix.unexplained, "gwh": mix.unexplained * mix.inflow, "prov": "origins"})
    return out


def lng_suppliers(landed: dict[str, float], suppliers: dict) -> dict:
    """Split LNG by producing country, as each landing country's statistics report it."""
    split: dict[str, float] = defaultdict(float)
    months, doubtful = set(), []
    for where, share in landed.items():
        known = suppliers.get(where)
        if known and known["verdict"] != "unusable":
            months.add(known["month"])
            for name, part in known["split"].items():
                split[name] += share * part
            if known["verdict"] == "doubtful" and share >= 0.005:
                doubtful.append(NAMES[where])
        else:
            split["Origin not reported"] += share
    rows = sorted(split.items(), key=lambda s: (s[0] == "Origin not reported", -s[1]))
    return {
        "rows": [{"label": name, "share": share} for name, share in rows if share >= 0.0005],
        "months": sorted(months),
        "doubtful": doubtful,
        "prov": "suppliers",
    }


def terminals(readings: list[Reading], zone: str) -> dict[str, float]:
    out: dict[str, float] = defaultdict(float)
    for r in readings:
        if r.country == zone and r.direction == "entry" and "LNG Entry point" in r.kind and r.gwh:
            out[r.point] += r.gwh
    return dict(sorted(out.items(), key=lambda t: -t[1]))


def entry_rows(day: Day, zone: str, readings: list[Reading]) -> list[dict]:
    rows = []
    for source, gwh in day.entries.get(zone, {}).items():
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
            origin = TURKISH_GAS.get(zone) if source == "TR" else STOPS.get(source)
            row["label"] = f"{NAMES[source]} pipeline"
            if origin:
                row["group"] = STOP_GROUPS[origin]
                if origin != source:
                    row["label"] = f"{NAMES[origin]} via {NAMES[source]}"
        rows.append(row)
    return _largest_first(rows)


def exit_rows(day: Day, zone: str) -> list[dict]:
    return _largest_first(
        {"label": USES.get(to) or NAMES[to], "gwh": gwh, "share": gwh / day.inflow(zone), "prov": "meters"}
        for to, gwh in day.exits.get(zone, {}).items()
    )


def _largest_first(rows) -> list[dict]:
    return sorted((r for r in rows if r["gwh"] >= 0.05), key=lambda r: -r["gwh"])


def trail_of(day: Day, zone: str, readings: list[Reading]) -> dict:
    trail, inflow = day.trail(zone), day.inflow(zone)
    legs, ends = [], []
    outside: dict[str, float] = defaultdict(float)

    for (a, b), share in trail.flows.items():
        if share < DRAWN:
            continue
        by: dict[str, float] = defaultdict(float)
        for origin, part in day.mixes[a].shares.items():
            by[group_of(origin)] += part * share * inflow
        if day.mixes[a].unexplained >= 0.0005:
            by["unexplained"] = day.mixes[a].unexplained * share * inflow
        by = {g: v for g, v in by.items() if v >= 0.001 * inflow}
        legs.append({"from": a, "to": b, "path": route(a, b), "by": by})

    for (b, origin), share in trail.sources.items():
        if share < DRAWN:
            continue
        gwh, group = share * inflow, group_of(origin)
        if group == "lng":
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
            outside[origin] += gwh
            legs.append({"from": origin, "to": b, "path": route(origin, b), "by": {group: gwh}})
    for origin, gwh in outside.items():
        ends.append({"label": NAMES[origin], "group": group_of(origin), "at": at(origin), "gwh": gwh})
    return {"legs": legs, "ends": ends}


def border_flows(day: Day) -> list[dict]:
    """Every pipeline flow between two countries, for Flows mode."""
    flows = dict(day.flows)
    for b, by_origin in day.sources.items():
        for origin, gwh in by_origin.items():
            if ":" not in origin:
                flows[origin, b] = gwh
    for a, uses in day.exits.items():
        for to, gwh in uses.items():
            if to not in USES and (a, to) not in flows:
                flows[a, to] = gwh  # leaves the traced area, such as Spain to Morocco
    return [
        {"from": NAMES[a], "to": NAMES[b], "codes": [a, b], "gwh": gwh, "path": route(a, b), "prov": "meters"}
        for (a, b), gwh in sorted(flows.items(), key=lambda f: -f[1])
        if gwh >= 0.05 and "SM" not in (a, b)
    ]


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
    if day.mixes[zone].unexplained >= 0.0005:
        notes.append("Part of the gas is unexplained, because a country it passed through reports nothing coming in.")
    if zone in ("CH", "MK", "MD"):
        notes.append(f"No grid operator in {name} reports to this feed, so these figures come from its neighbours.")
    return notes


def build(raw: Path, date: str, as_briefed: bool = False, suppliers: dict | None = None) -> dict:
    """The page data of one gas day. `suppliers` comes from Eurostat."""
    everything = load(raw, date)
    readings = everything if as_briefed else corrected(everything)
    day, full = trace(readings), trace(everything)
    used = [r for r in readings if r.gwh is not None]
    provisional = sum(r.provisional for r in used)
    source = {"source": "ENTSOG Transparency Platform", "url": flows_url(date), "date": date, "key": "entsog"}
    zones = [z for z in day.mixes if z not in NOT_COUNTRIES and z not in ALIASES and day.inflow(z) > 0]
    counted_twice = {
        z: sum((r.gwh or 0) for r in everything if r.country == z and r.direction == "entry")
        - sum((r.gwh or 0) for r in readings if r.country == z and r.direction == "entry")
        for z in zones
    }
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
            "suppliers": {
                "source": "Eurostat, nrg_ti_gasm",
                "url": LNG_MONTHLY,
                "date": max((c["month"] for c in (suppliers or {}).values()), default=date),
                "key": "eurostat",
                "kind": "calculated",
                "note": "The LNG share above, split by producing country in the way each landing country's import statistics report it for the newest month.",
            },
        },
        "aliases": ALIASES,
        "zones": {
            z: {
                "name": NAMES[z],
                "inflow": {"gwh": day.inflow(z), "prov": "meters"},
                "notes": notes_for(day, z, counted_twice[z], readings),
                "origins": origin_rows(day, z, suppliers or {}),
                "entries": entry_rows(day, z, readings),
                "exits": exit_rows(day, z),
                "trail": trail_of(day, z, readings),
            }
            for z in sorted(zones, key=NAMES.get)
        },
        "flows": border_flows(day),
    }  # fmt: skip


def write(path: Path, data: dict) -> None:
    rounded = json.loads(json.dumps(data), parse_float=lambda x: round(float(x), 5))
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = path.with_suffix(".new")  # a crash halfway must not damage the last good file
    fresh.write_text(json.dumps(rounded, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    fresh.replace(path)
