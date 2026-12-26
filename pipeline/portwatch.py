"""IMF PortWatch: ships per day through the world's sea chokepoints."""

from __future__ import annotations

import urllib.parse
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from web import get_json

HOST = "https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services"
PLACES = f"{HOST}/PortWatch_chokepoints_database/FeatureServer/0/query?where=1%3D1&outFields=portid,portname,lat,lon&f=json"
PAGE = "https://portwatch.imf.org"


def counts_url(where: str, skip: int = 0) -> str:
    return (
        f"{HOST}/Daily_Chokepoints_Data/FeatureServer/0/query?where={urllib.parse.quote(where)}"
        f"&outFields=portid,date,n_tanker,n_total&orderByFields=date,portid&resultRecordCount=1000&resultOffset={skip}&f=json"
    )


def rows(where: str) -> list[dict]:
    out: list[dict] = []
    while True:
        answer = get_json(counts_url(where, len(out)))
        if "error" in answer:
            raise RuntimeError(f"PortWatch: {answer['error']}")
        out += [f["attributes"] for f in answer["features"]]
        if not answer.get("exceededTransferLimit"):
            return out


def fetch(days: int = 45) -> list[dict]:
    """The last days at every chokepoint, and the average of the newest seven."""
    since = date.today() - timedelta(days=days)
    places = [f["attributes"] for f in get_json(PLACES)["features"]]
    return chokepoints(places, rows(f"date >= DATE '{since}'"))


def fetch_history(portid: str, since: str) -> list[dict]:
    return [r | {"date": iso(r["date"])} for r in rows(f"portid = '{portid}' AND date >= DATE '{since}'")]


def chokepoints(places: list[dict], counts: list[dict]) -> list[dict]:
    series: dict[str, list[list]] = defaultdict(list)
    for r in counts:
        series[r["portid"]].append([iso(r["date"]), r["n_tanker"], r["n_total"]])
    out = []
    for p in places:
        days = sorted(series.get(p["portid"], []))
        if not days:
            continue
        week = days[-7:]
        out.append({
            "id": p["portid"],
            "name": p["portname"],
            "at": [p["lon"], p["lat"]],
            "until": days[-1][0],
            "tankers": sum(d[1] for d in week) / len(week),
            "ships": sum(d[2] for d in week) / len(week),
            "days": days,
        })  # fmt: skip
    return sorted(out, key=lambda c: -c["tankers"])


def iso(value: str | int) -> str:
    """Dates come as text, or as milliseconds from older versions of the service."""
    if isinstance(value, int):
        return datetime.fromtimestamp(value / 1000, timezone.utc).date().isoformat()
    return value[:10]
