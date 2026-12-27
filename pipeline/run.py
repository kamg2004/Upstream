"""Fetch everything and rewrite what the site reads.

    python pipeline/run.py                 every source
    python pipeline/run.py gas prices      only these jobs
    python pipeline/run.py gas --since 2026-12-11

Each job stands on its own. When a source fails, its files stay as they were and
status.json says since when, so the site can show how old they are.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import traceback
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import baci
import countries
import elia
import entsog
import eurostat
import gem
import gie
import portwatch
import power
import prices
import publish
import scenes
import smard
import world
from publish import OUT, write

ROOT = Path(__file__).resolve().parents[1]
SOURCES = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
REVISED = 7  # days; operators still correct their readings for about a week
WEEKLY = 6.5  # days
ENOUGH = 600  # readings; a gas day has about 800 and arrives the next morning


def read(name: str) -> dict | None:
    path = OUT / name
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def past_days(since: str | None) -> list[str]:
    """The last seven days, or every day since the given one, up to yesterday."""
    yesterday = date.today() - timedelta(days=1)
    first = date.fromisoformat(since) if since else yesterday - timedelta(days=REVISED - 1)
    return [(first + timedelta(days=n)).isoformat() for n in range((yesterday - first).days + 1)]


def have(folder: str) -> list[str]:
    return sorted(p.stem for p in (OUT / folder).glob("*.json"))


# Every job returns the newest date its data covers.


def lng_suppliers(_: str | None) -> str:
    found = eurostat.fetch_lng()
    if not found["countries"]:
        raise RuntimeError("Eurostat's answer holds no LNG imports")
    write(OUT / "suppliers.json", found)
    return max(c["month"] for c in found["countries"].values())


def gas(since: str | None) -> str:
    days = past_days(since)
    known = read("suppliers.json") if SOURCES["eurostat"]["publish"] else None
    raw = entsog.download(days)
    newest = None
    for day in days:
        if sum(r.gwh is not None for r in entsog.load(raw, day)) < ENOUGH:
            continue  # not in yet
        write(OUT / "origins" / f"{day}.json", publish.build(raw, day, suppliers=(known or {}).get("countries")))
        newest = day
    if not newest:
        raise RuntimeError("ENTSOG's answers hold too few readings")
    return newest


def tanks(since: str | None) -> str:
    newest = None
    for day in past_days(since):
        zones = gie.fetch(day)
        if not zones:
            continue
        source = {"source": "GIE AGSI and ALSI", "url": "https://agsi.gie.eu", "date": day, "key": "gie", "kind": "measured"}
        write(OUT / "tanks" / f"{day}.json", {
            "date": day,
            "provenance": {
                "storage": source | {"note": "Reported by the storage operators to Gas Infrastructure Europe."},
                "lng": source | {"url": "https://alsi.gie.eu", "note": "Reported by the terminal operators to Gas Infrastructure Europe."},
            },
            "zones": zones,
        })  # fmt: skip
        newest = day
        time.sleep(1)  # GIE allows 60 calls a minute
    if not newest:
        raise RuntimeError("GIE has no data for these days")
    return newest


def day_ahead(since: str | None) -> str:
    weeks = 2 if not since else (date.today() - date.fromisoformat(since)).days // 7 + 2
    found = smard.fetch(weeks)
    newest = None
    for day, zones in sorted(found.items()):
        if since and day < since:
            continue
        write(OUT / "prices" / f"{day}.json", prices.build(day, zones))
        newest = day
    if not newest:
        raise RuntimeError("SMARD has no complete days")
    return newest


def belgian_power(since: str | None) -> str:
    newest = None
    days = past_days(since) if since else past_days(None)[-3:]
    for day in days:
        found = elia.fetch(day)
        if found:
            write(OUT / "power" / f"{day}.json", power.build(found, read(f"origins/{day}.json")))
            newest = day
    if not newest:
        raise RuntimeError("Elia has no complete days yet")
    return newest


def ships(_: str | None) -> str:
    places = portwatch.fetch()
    strait = portwatch.fetch_history("chokepoint6", scenes.HISTORY_SINCE)
    until = max(p["until"] for p in places)
    write(OUT / "ships.json", {
        "until": until,
        "provenance": {
            "source": "IMF PortWatch", "url": portwatch.PAGE, "date": until, "key": "portwatch", "kind": "calculated",
            "note": "Average of PortWatch's counts over the newest seven days. Counted by transponder, so ships sailing dark are missing.",
        },
        "places": places,
        "hormuz": [[r["date"], r["n_tanker"], r["n_total"]] for r in strait],
    })  # fmt: skip
    return until


def mix(_: str | None) -> str:
    balance, made = eurostat.fetch_balance(), eurostat.fetch_power(f"{date.today().year - 1}-06")
    if not balance["countries"]:
        raise RuntimeError("Eurostat's answer holds no energy balances")
    for code, country in balance["countries"].items():
        place = publish.PLACES.get({"NO": "NORWAY"}.get(code, code))
        country["name"] = MORE_NAMES.get(code) or publish.NAMES[code]
        country["at"] = [place["lon"], place["lat"]] if place else None
        country["power"] = made.get(code)
    newest = str(balance["years"][-1])
    source = {"source": "Eurostat", "date": newest, "key": "eurostat", "kind": "reported"}
    balance["provenance"] = {
        "balance": source | {"source": "Eurostat, nrg_bal_c", "url": eurostat.BALANCE, "note": "Gross available energy: everything the country used, for heat, transport, industry and power."},
        "share": source | {"source": "Eurostat, nrg_bal_c", "url": eurostat.BALANCE, "kind": "calculated", "note": "Share of the country's gross available energy."},
        "power": source | {"source": "Eurostat, nrg_cb_pem", "url": eurostat.POWER.format(since=f"{date.today().year - 1}-06"), "kind": "calculated", "note": "Share of the power generated in the country that month."},
    }  # fmt: skip
    write(OUT / "mix.json", balance)
    return newest


MORE_NAMES = {
    "AL": "Albania", "BA": "Bosnia and Herzegovina", "CY": "Cyprus", "GE": "Georgia", "IS": "Iceland",
    "ME": "Montenegro", "MT": "Malta", "XK": "Kosovo", "LI": "Liechtenstein", "AM": "Armenia",
}  # fmt: skip


def world_mix(_: str | None) -> str:
    """The sources are yearly and one is a large file, so a copy younger than a week is good enough."""
    before = read("mix-world.json") or {}
    now = datetime.now(timezone.utc)
    if before.get("fetched") and now - datetime.fromisoformat(before["fetched"]) < timedelta(days=WEEKLY):
        return before["until"]
    found = world.fetch()
    newest = str(found["years"][-1])
    eurostat_says = (read("mix.json") or {}) if SOURCES["eurostat"]["publish"] else {}
    # Eurostat knows its countries better, wood included, unless a country stopped reporting to it.
    found["replaces"] = [
        code for code, c in eurostat_says.get("countries", {}).items()
        if code in found["countries"] and eurostat_says["years"][c["latest"]] < int(newest) - 1
    ]  # fmt: skip
    eia = {"source": "US Energy Information Administration, International Energy Statistics", "url": world.EIA_PAGE, "date": newest, "key": "eia"}
    without = "Wood and dung burned in homes are not counted."
    found |= {
        "fetched": now.isoformat(timespec="seconds"),
        "until": newest,
        "provenance": {
            "balance": eia | {"kind": "reported", "note": f"Primary energy consumption, converted from British thermal units. {without}"},
            "share": eia | {"kind": "calculated", "note": f"Share of the country's primary energy consumption. {without}"},
            "sum": eia | {"kind": "calculated", "note": f"The countries of this part of the world, added up by Upstream. {without}"},
            "coal": eia | {"kind": "reported", "note": "All coal, coke left out."},
            "power": {"source": "Ember, Yearly Electricity Data", "url": world.EMBER_PAGE, "date": newest, "key": "ember", "kind": "calculated", "note": "Share of the power generated in that year. Oil includes other fossil fuels."},
        },
    }  # fmt: skip
    write(OUT / "mix-world.json", found)
    return newest


def trade(_: str | None) -> str:
    years = baci.flows(baci.rows())
    for year, goods in years.items():
        write(OUT / "trade" / f"{year}.json", baci.year_file(year, goods))
    write(OUT / "trade-totals.json", baci.totals(years))
    return str(max(years))


def plants(_: str | None) -> str:
    built = gem.units()
    source = {
        "source": "Global Energy Monitor, Global Integrated Power Tracker", "url": gem.PAGE, "date": "2026-09", "key": "gem",
    }  # fmt: skip
    capacity = gem.capacity(built, date.today().year)
    capacity["provenance"] = source | {"kind": "calculated", "note": "Capacity of the listed plants, added up by Upstream. September 2026 release. Rooftop solar and many small plants aren't listed."}
    write(OUT / "plants.json", gem.plants(built))
    write(OUT / "capacity.json", capacity)
    return "2026-09"


def stories(_: str | None) -> str:
    kept = {s["id"]: s for s in (read("scenes.json") or {"scenes": []})["scenes"]}
    problems = []
    for name, build in scenes.SCENES.items():
        try:
            kept[name] = build(OUT)
        except (OSError, KeyError, StopIteration, ValueError, IndexError) as error:
            problems.append(f"{name}: {error!r}")
    write(OUT / "scenes.json", {"scenes": [kept[n] for n in scenes.SCENES if n in kept]})
    if problems:
        raise RuntimeError("; ".join(problems))
    return date.today().isoformat()


# job -> (what it needs, the function, the files to take down when a source is switched off).
# The order matters: later jobs read what earlier ones wrote.
JOBS: dict[str, tuple[list[str], Callable[[str | None], str], list[str]]] = {
    "suppliers": (["eurostat"], lng_suppliers, ["suppliers.json"]),
    "gas": (["entsog"], gas, ["origins/*.json"]),
    "tanks": (["gie"], tanks, ["tanks/*.json"]),
    "prices": (["smard"], day_ahead, ["prices/*.json"]),
    "power": (["elia", "entsog"], belgian_power, ["power/*.json"]),
    "ships": (["portwatch"], ships, ["ships.json"]),
    "mix": (["eurostat"], mix, ["mix.json"]),
    "world-mix": (["eia", "ember"], world_mix, ["mix-world.json"]),
    "trade": (["baci"], trade, ["trade/*.json", "trade-totals.json"]),
    "plants": (["gem"], plants, ["plants.json", "capacity.json", "pipelines.json"]),
    "scenes": (["entsog", "eurostat", "portwatch", "smard"], stories, ["scenes.json"]),
}


HOURLY = {"prices", "power"}


def due(status: dict, now: datetime) -> list[str]:
    """The jobs whose turn it is. GitHub often starts scheduled runs late or not
    at all, so what to fetch follows from the age of the data, not from the clock."""
    yesterday = (now.date() - timedelta(days=1)).isoformat()
    out = []
    for name in JOBS:
        last = status.get(name, {}).get("checked")
        hours = (now - datetime.fromisoformat(last)).total_seconds() / 3600 if last else 1e9
        # Yesterday's gas arrives in the morning, so keep looking until it is there.
        waiting = name in ("gas", "tanks", "scenes") and (status.get("gas", {}).get("until") or "") < yesterday
        if hours >= (0.5 if name in HOURLY else 2 if waiting else 11):
            out.append(name)
    return out


def take_down(patterns: list[str]) -> None:
    for pattern in patterns:
        for path in OUT.glob(pattern):
            path.unlink()


def strip_suppliers() -> None:
    """The gas days carry Eurostat's split of the LNG, so it has to leave them too."""
    for day in have("origins"):
        data = read(f"origins/{day}.json")
        for zone in data["zones"].values():
            for row in zone["origins"]:
                row.pop("suppliers", None)
        write(OUT / "origins" / f"{day}.json", data)


def run(jobs: list[str], since: str | None) -> int:
    status, failures = read("status.json") or {}, 0
    for name, (needs, work, files) in JOBS.items():
        off = [s for s in needs if not SOURCES[s]["publish"]]
        if off:
            take_down(files)
            if name == "suppliers":
                strip_suppliers()
            status[name] = {"source": needs[0], "off": True}
            continue
        if name not in jobs:
            continue
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        before = status.get(name, {})
        started = time.monotonic()
        try:
            until = work(since)
            status[name] = {"source": needs[0], "ok": True, "checked": now, "good": now, "until": until}
            print(f"{name}: up to {until}, {time.monotonic() - started:.0f} s")
        except Exception as error:  # one broken source must never stop the others
            failures += 1
            status[name] = {"source": needs[0], "ok": False, "checked": now, "good": before.get("good"), "until": before.get("until")}
            print(f"{name}: failed, keeping the last good data. {error!r}", file=sys.stderr)
            if not isinstance(error, (OSError, RuntimeError)):
                traceback.print_exc()
    write(OUT / "status.json", status)
    write(OUT / "countries.json", {"regions": countries.REGIONS, "countries": countries.load()})
    write(OUT / "sources.json", {k: v for k, v in SOURCES.items() if v["publish"]})
    write(OUT / "index.json", {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "gas": have("origins"), "prices": have("prices"), "power": have("power"), "tanks": have("tanks"),
    })  # fmt: skip
    return failures


if __name__ == "__main__":
    ask = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ask.add_argument("jobs", nargs="*", help=f"any of: {', '.join(JOBS)}")
    ask.add_argument("--since", help="also fetch older days, from this date on")
    ask.add_argument("--due", action="store_true", help="only the jobs whose turn it is")
    given = ask.parse_args()
    if unknown := set(given.jobs) - set(JOBS):
        ask.error(f"unknown job: {', '.join(unknown)}")
    chosen = due(read("status.json") or {}, datetime.now(timezone.utc)) if given.due else given.jobs or list(JOBS)
    # A source that is down is normal and shows on the site. Only a run without any success is an error.
    sys.exit(1 if run(chosen, given.since) == len(chosen) > 0 else 0)
