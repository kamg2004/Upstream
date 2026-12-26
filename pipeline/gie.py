"""GIE: how full Europe's gas storage and LNG tanks are."""

from __future__ import annotations

from web import get_json, secret

HOSTS = {"storage": "https://agsi.gie.eu", "lng": "https://alsi.gie.eu"}
CODES = {"GB*": "UK"}  # GIE marks its own estimate for the UK with a star
QUALITY = {"C": "confirmed", "E": "estimated"}


def fetch(day: str) -> dict[str, dict]:
    """{"BE": {"storage": {...}, "lng": {...}}} for one gas day."""
    key = secret("GIE_API_KEY")
    if not key:
        raise RuntimeError("GIE_API_KEY is missing")
    answers = {kind: get_json(f"{host}/api?date={day}&size=100", {"x-key": key}) for kind, host in HOSTS.items()}
    return parse(answers, day)


def parse(answers: dict[str, dict], day: str) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for kind, answer in answers.items():
        for region in answer["data"]:
            for c in region.get("children") or []:
                if c["code"].endswith("*") and c["code"] not in CODES:
                    continue  # a second row for a country, on another way of counting
                if c["status"] not in QUALITY or c["gasDayStart"] != day:
                    continue  # N means GIE has no data
                row = storage(c) if kind == "storage" else lng(c)
                if row:
                    out.setdefault(CODES.get(c["code"], c["code"]), {})[kind] = row | {"quality": QUALITY[c["status"]]}
    return out


def storage(c: dict) -> dict | None:
    if number(c["full"]) is None:
        return None
    return {
        "full": number(c["full"]) / 100,
        "gwh": number(c["gasInStorage"]) * 1000,
        "injection": number(c["injection"]),
        "withdrawal": number(c["withdrawal"]),
    }


def lng(c: dict) -> dict | None:
    held, room = number(c["inventory"]["gwh"]), number(c["dtmi"]["gwh"])
    if held is None or not room:
        return None
    return {"full": held / room, "gwh": held, "sendOut": number(c["sendOut"])}


def number(text: str | None) -> float | None:
    """GIE writes numbers as text, and "-" when there is none."""
    try:
        return float(text)
    except (TypeError, ValueError):
        return None
