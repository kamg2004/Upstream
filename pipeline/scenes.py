"""The guided scenes: a camera path, a few sentences, and numbers that each carry their source.

A step's text names its numbers in braces. The site fills them in and links each
one. Numbers come from the files the pipeline publishes, so a scene can't drift
away from the maps. A scene whose data is missing raises, and keeps its last version.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import eurostat
from smard import NAMES as ZONES

BAN = {
    "source": "European Commission",
    "url": "https://energy.ec.europa.eu/strategy/repowereu-phase-out-russian-energy-imports_en",
    "date": "2027-01-01",
    "kind": "reported",
}
CRISIS = {
    "source": "Wikipedia, 2026 Strait of Hormuz crisis",
    "url": "https://en.wikipedia.org/wiki/2026_Strait_of_Hormuz_crisis",
    "date": "2026-02-28",
    "kind": "reported",
}
CRISIS_DAY = "2026-02-28"
BLUE, ORANGE = "#338ced", "#e76624"


def number(text: str, unit: str, what: str, prov: dict) -> dict:
    return {"text": text, "unit": unit, "what": what, "prov": prov}


def pct(share: float) -> str:
    return f"{100 * share:.0f}"


def day_name(iso: str) -> str:
    d = date.fromisoformat(iso[:10])
    return f"{d.day} {d:%B}"


def month_name(month: str) -> str:
    return f"{date.fromisoformat(month + '-01'):%B %Y}"


def eurostat_prov(month: str, note: str = "") -> dict:
    return {"source": "Eurostat, nrg_ti_gasm", "url": eurostat.LNG_MONTHLY, "date": month, "kind": "reported", "note": note}


def zeebrugge(data: Path) -> dict:
    # The scene is about the last weeks before the ban, so it stops following the feed on 1 January.
    days = sorted(p.stem for p in (data / "origins").glob("*.json") if p.stem < "2027-01-01")
    newest = days[-1]
    gas = _read(data / "origins" / f"{newest}.json")
    belgium = gas["zones"]["BE"]
    lng = next(r for r in belgium["entries"] if r.get("group") == "lng")
    germany = next(r for r in belgium["exits"] if r["label"] == "Germany")
    meters = gas["provenance"]["meters"]

    past = _read(data / "suppliers.json")["history"]["BE"]
    russia, months = past["shares"]["Russia"], past["months"]
    warning = "Belgium's monthly figures for 2024 name other suppliers than its yearly figures for 17% of the LNG, so read the split with care."
    newest_month = eurostat_prov(months[-1], warning)
    whole_year = [i for i, m in enumerate(months) if m.startswith("2026")]
    volume = sum(past["million_m3"][i] for i in whole_year)
    share = sum(russia[i] * past["million_m3"][i] for i in whole_year) / volume
    top = max(whole_year, key=lambda i: russia[i])
    chart = {
        "title": "Russia's share of the LNG landed in Belgium",
        "unit": "%",
        "color": "#9887ef",
        "points": [[m, 100 * s] for m, s in zip(months, russia)],
        "prov": newest_month,
    }
    terminal = [3.2, 51.35]
    return {
        "id": "zeebrugge",
        "title": "Zeebrugge at New Year 2027",
        "summary": "The EU ban on Russian LNG reaches long-term contracts.",
        "steps": [
            {
                "title": "Gas comes ashore at Zeebrugge",
                "text": "On {day}, {lng} GWh of gas came ashore as LNG at Zeebrugge. That was {share}% of everything that entered Belgium.",
                "numbers": {
                    "day": number(day_name(newest), "", "Newest gas day in this scene", meters),
                    "lng": number(f"{lng['gwh']:.0f}", "GWh", "LNG landed at Zeebrugge", meters),
                    "share": number(pct(lng["share"]), "% of inflow", "LNG in Belgium's gas inflow", meters),
                },
                "view": {"mode": "origins", "country": "BE", "date": newest, "camera": [*terminal, 6.2, 0, 30]},
            },
            {
                "title": "Part of it is Russian",
                "text": "In {month}, Russia supplied {now}% of Belgium's LNG. Counted from January on it was {year}%, with a peak of {peak}% in {peakMonth}.",
                "numbers": {
                    "month": number(month_name(months[-1]), "", "Newest month with figures", newest_month),
                    "now": number(pct(russia[-1]), "% of LNG", "Russia's share of Belgium's LNG", newest_month),
                    "year": number(pct(share), "% of LNG", f"Russia's share, January to {month_name(months[-1])}", newest_month | {"kind": "calculated"}),
                    "peak": number(pct(russia[top]), "% of LNG", "Highest monthly share in 2026", eurostat_prov(months[top], warning)),
                    "peakMonth": number(month_name(months[top]).split()[0], "", "Month of the highest share", eurostat_prov(months[top], warning)),
                },
                "chart": chart,
                "view": {"mode": "origins", "country": "BE", "date": newest, "camera": [30, 60, 2.6, 0, 0]},
            },
            {
                "title": "From 1 January the contracts stop too",
                "text": "The EU already bans short-term deals for Russian LNG. From {ban}, the ban also covers long-term contracts.",
                "numbers": {"ban": number("1 January 2027", "", "Ban on long-term contracts for Russian LNG", BAN)},
                "view": {"mode": "origins", "country": "BE", "date": newest, "camera": [*terminal, 5.2, 0, 0]},
            },
            {
                "title": "The gas doesn't stop in Belgium",
                "text": "{out} GWh crossed from Belgium into Germany on {day}. A change at Zeebrugge therefore reaches further than Belgium.",
                "numbers": {
                    "out": number(f"{germany['gwh']:.0f}", "GWh", "Gas from Belgium to Germany", meters),
                    "day": number(day_name(newest), "", "Newest gas day in this scene", meters),
                },
                "view": {"mode": "flows", "country": "DE", "date": newest, "camera": [7.5, 51.2, 4.8, 0, 0]},
            },
        ],
    }


def hormuz(data: Path) -> dict:
    ships = _read(data / "ships.json")
    prov, dark = ships["provenance"], "Ships that switch off their transponder aren't counted."
    days = ships["hormuz"]
    before = [d for d in days if d[0] < CRISIS_DAY]
    after = [d for d in days if d[0] > CRISIS_DAY]
    week = days[-7:]
    mean = lambda rows: sum(r[1] for r in rows) / len(rows)  # noqa: E731
    averaged = lambda rows: prov | {"kind": "calculated", "date": rows[-1][0], "note": f"Average of PortWatch's daily counts from {rows[0][0]} to {rows[-1][0]}. {dark}"}  # noqa: E731

    past = _read(data / "suppliers.json")["history"]["IT"]
    qatar = dict(zip(past["months"], past["shares"]["Qatar"]))
    newest = past["months"][-1]
    chart = {
        "title": "Tankers through Hormuz per day",
        "unit": "tankers",
        "color": BLUE,
        "points": [[d[0], d[1]] for d in days],
        "mark": {"at": CRISIS_DAY, "label": "Crisis begins"},
        "prov": prov | {"note": dark},
    }
    strait = [56.5, 26.4]
    return {
        "id": "hormuz",
        "title": "Tankers through Hormuz in 2026",
        "summary": "What the crisis did to the traffic, and to Italy's gas.",
        "steps": [
            {
                "title": "The way out of the Gulf",
                "text": "Between {from} and the start of the crisis, {before} tankers a day passed the Strait of Hormuz.",
                "numbers": {
                    "from": number(day_name(before[0][0]) + " 2025", "", "First day of this comparison", prov),
                    "before": number(f"{mean(before):.0f}", "tankers a day", "Average before the crisis", averaged(before)),
                },
                "chart": chart,
                "view": {"mode": "flows", "date": None, "camera": [*strait, 4.6, 0, 0]},
            },
            {
                "title": "Then the traffic collapsed",
                "text": "The crisis began on {start}. Since then the average has been {after} tankers a day, and in the week to {until} it was {week}. " + dark,
                "numbers": {
                    "start": number("28 February 2026", "", "Start of the crisis", CRISIS),
                    "after": number(f"{mean(after):.1f}", "tankers a day", "Average since the crisis began", averaged(after)),
                    "until": number(day_name(week[-1][0]), "", "Newest day with counts", prov | {"date": week[-1][0]}),
                    "week": number(f"{mean(week):.1f}", "tankers a day", "Average of the newest seven days", averaged(week)),
                },
                "chart": chart,
                "view": {"mode": "flows", "date": None, "camera": [*strait, 5.6, 0, 40]},
            },
            {
                "title": "Italy felt it two months later",
                "text": "Qatar ships its LNG through Hormuz. In {feb} it supplied {share}% of Italy's LNG, in {apr} {later}%, and in {last} {now}%.",
                "numbers": {
                    "feb": number("February", "", "Last month before the crisis", eurostat_prov("2026-02")),
                    "share": number(pct(qatar["2026-02"]), "% of LNG", "Qatar's share of Italy's LNG", eurostat_prov("2026-02")),
                    "apr": number("April", "", "Second month after the start", eurostat_prov("2026-04")),
                    "later": number(pct(qatar["2026-04"]), "% of LNG", "Qatar's share of Italy's LNG", eurostat_prov("2026-04", "Italy reports no LNG from Qatar for this month.")),
                    "last": number(month_name(newest).split()[0], "", "Newest month with figures", eurostat_prov(newest)),
                    "now": number(pct(qatar[newest]), "% of LNG", "Qatar's share of Italy's LNG", eurostat_prov(newest)),
                },
                "chart": {
                    "title": "Qatar's share of the LNG landed in Italy",
                    "unit": "%",
                    "color": ORANGE,
                    "points": [[m, 100 * s] for m, s in qatar.items()],
                    "prov": eurostat_prov(newest),
                },
                "view": {"mode": "origins", "country": "IT", "date": None, "camera": [30, 36, 3, 0, 0]},
            },
        ],
    }


def december_27(data: Path) -> dict:
    day = "2026-12-27"
    prices = _read(data / "prices" / f"{day}.json")
    zones, average, gap, price = prices["zones"], prices["provenance"]["average"], prices["provenance"]["gap"], prices["provenance"]["price"]
    avg = lambda z: f"{zones[z]['avg']:.0f}"  # noqa: E731
    widest = max(prices["borders"], key=lambda b: b["gap"])
    low, high = zones["DE_LU"]["low"], zones["IT_NORD"]["high"]
    clock = lambda minute: f"{minute // 60:02d}:{minute % 60:02d}"  # noqa: E731
    others = [z for z in widest["zones"] if z != "IT_NORD"]
    step = lambda camera: {"mode": "prices", "date": day, "camera": camera}  # noqa: E731
    return {
        "id": "prices",
        "title": "Power prices on 27 December 2026",
        "summary": "Germany paid €35, northern Italy €177.",
        "steps": [
            {
                "title": "One Sunday, two prices",
                "text": "For {day}, power averaged €{de} per MWh in Germany and €{it} in northern Italy.",
                "numbers": {
                    "day": number("27 December 2026", "", "Day of delivery", price),
                    "de": number(avg("DE_LU"), "€/MWh", "Average price in Germany and Luxembourg", average),
                    "it": number(avg("IT_NORD"), "€/MWh", "Average price in northern Italy", average),
                },
                "view": step([10, 48, 4, 0, 50]),
            },
            {
                "title": "The step is at the Alps",
                "text": "The widest gap on this map lies between " + " and ".join(ZONES[z].replace("Northern", "northern") for z in [*others, "IT_NORD"]) + ": €{gap}. Power goes from cheap to expensive, but only as much as the lines can carry.",
                "numbers": {"gap": number(f"{widest['gap']:.0f}", "€/MWh", "Difference between the average prices", gap)},
                "view": step([10, 45.6, 5.4, 0, 55]),
            },
            {
                "title": "The gap moves with the clock",
                "text": "Germany's lowest price was €{low}, at {lowAt}. Northern Italy's highest was €{high}, at {highAt}. Drag the time slider in Prices to follow the day.",
                "numbers": {
                    "low": number(f"{low[1]:.0f}", "€/MWh", "Lowest quarter of an hour in Germany and Luxembourg", price),
                    "lowAt": number(clock(low[0]), "", "Start of that quarter of an hour, Brussels time", price),
                    "high": number(f"{high[1]:.0f}", "€/MWh", "Highest quarter of an hour in northern Italy", price),
                    "highAt": number(clock(high[0]), "", "Start of that quarter of an hour, Brussels time", price),
                },
                "view": step([9, 49.5, 4.4, -20, 55]),
            },
        ],
    }  # fmt: skip


SCENES = {"zeebrugge": zeebrugge, "hormuz": hormuz, "prices": december_27}
HISTORY_SINCE = (date.fromisoformat(CRISIS_DAY) - timedelta(days=89)).isoformat()  # 1 December 2025


def _read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))
