"""SMARD, the German grid regulator's data site: day-ahead power prices without a key."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from zoneinfo import ZoneInfo

from web import get_json

BASE = "https://www.smard.de/app/chart_data"
PAGE = "https://www.smard.de/en/marktdaten"
IDS = {
    "DE_LU": 4169, "BE": 4996, "FR": 254, "NL": 256, "AT": 4170, "CH": 259, "PL": 257,
    "CZ": 261, "DK_1": 252, "DK_2": 253, "NO_2": 4997, "IT_NORD": 255, "SI": 260, "HU": 262,
}  # fmt: skip
NAMES = {
    "DE_LU": "Germany and Luxembourg", "BE": "Belgium", "FR": "France", "NL": "Netherlands",
    "AT": "Austria", "CH": "Switzerland", "PL": "Poland", "CZ": "Czechia", "DK_1": "Denmark West",
    "DK_2": "Denmark East", "NO_2": "Norway South", "IT_NORD": "Northern Italy", "SI": "Slovenia",
    "HU": "Hungary",
}  # fmt: skip
BRUSSELS = ZoneInfo("Europe/Brussels")  # the market's day runs on this clock


def series_url(zone: str, week: int) -> str:
    return f"{BASE}/{IDS[zone]}/DE/{IDS[zone]}_DE_quarterhour_{week}.json"


def fetch(weeks: int = 3) -> dict[str, dict[str, list]]:
    """{"2026-12-24": {"BE": [[minutes after midnight, EUR/MWh], ...]}} for the newest weeks."""
    out: dict[str, dict[str, list]] = defaultdict(dict)
    for zone, number in IDS.items():
        starts = get_json(f"{BASE}/{number}/DE/index_quarterhour.json", pause=2)["timestamps"][-weeks:]
        points = [p for w in starts for p in get_json(series_url(zone, w), pause=2)["series"]]
        for day, prices in by_day(points).items():
            out[day][zone] = prices
    return dict(out)


def by_day(points: list[list]) -> dict[str, list]:
    """Sort prices into market days, keeping complete days only."""
    days: dict[str, list] = defaultdict(list)
    lengths: dict[str, int] = defaultdict(int)
    for stamp, price in points:
        local = datetime.fromtimestamp(stamp / 1000, BRUSSELS)
        day = local.date().isoformat()
        lengths[day] += 1
        if price is not None:
            days[day].append([local.hour * 60 + local.minute, price])
    # 96 quarter-hours, or 92 and 100 on the days the clocks change.
    return {d: p for d, p in days.items() if len(p) == lengths[d] and len(p) in (92, 96, 100)}
