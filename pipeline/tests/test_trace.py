"""The tables in BRIEF.md, and what changes when repeated readings are left out."""

from collections import defaultdict

import pytest
from corrections import corrected
from entsog import RAW, load
from publish import build
from trace import trace

FROZEN = RAW / "2026-12-26"

# Percent of each country's inflow. Own fields are "fields:<country>".
DEC_24 = {
    "BE": {"NO": 55.6, "lng": 37.4, "storage": 0.9, "fields:BE": 0, "fields:UK": 6.0},
    "UK": {"NO": 50.7, "lng": 29.9, "storage": 0.2, "fields:UK": 19.2},
    "FR": {"NO": 34.7, "lng": 35.6, "storage": 29.1, "fields:FR": 0.6},
    "NL": {"NO": 17.5, "lng": 44.4, "storage": 23.0, "fields:NL": 14.1, "fields:UK": 0.9},
    "DE": {"NO": 65.4, "lng": 25.3, "storage": 4.6, "fields:DE": 1.8, "fields:NL": 2.0, "fields:UK": 0.9},
    "IT": {"NO": 0, "lng": 32.0, "storage": 28.0, "fields:IT": 3.3, "DZ": 22.9, "AZ": 13.7},
}
DEC_22 = {"BE": {"lng": 47.5, "NO": 44.1, "storage": 6.5, "fields:UK": 1.7}}
BE_IN = {"NO": 484.3, "UK": 395.2, "lng": 338.3, "FR": 36.1}
BE_OUT = {"DE": 757.8, "homes": 242.0, "NL": 123.3, "industry": 71.5, "power": 26.8, "FR": 16.7}


def percent(day, zone):
    out = defaultdict(float)
    for origin, share in day.mixes[zone].shares.items():
        out[origin if origin.startswith("fields") else origin.split(":")[0]] += 100 * share
    return out


@pytest.fixture(scope="module")
def briefed():
    return {d: trace(load(FROZEN, d)) for d in ("2026-12-22", "2026-12-24")}


@pytest.fixture(scope="module")
def cleaned():
    return {d: trace(corrected(load(FROZEN, d))) for d in ("2026-12-22", "2026-12-24")}


@pytest.mark.parametrize(
    ("date", "zone", "expected"),
    [("2026-12-24", z, e) for z, e in DEC_24.items()] + [("2026-12-22", z, e) for z, e in DEC_22.items()],
)
def test_brief_origins(briefed, date, zone, expected):
    """Same frozen readings as the brief, so this holds to the last digit it gives."""
    got = percent(briefed[date], zone)
    assert {o: got[o] for o in expected} == pytest.approx(expected, abs=0.051)
    assert briefed[date].mixes[zone].unexplained < 0.001


def test_brief_belgium_in_and_out(briefed):
    day = briefed["2026-12-24"]
    assert {k: v for k, v in day.entries["BE"].items() if v} == pytest.approx(BE_IN, abs=0.051)
    assert {k: v for k, v in day.exits["BE"].items() if v} == pytest.approx(BE_OUT, abs=0.051)


def test_brief_incomplete_countries(briefed):
    day = briefed["2026-12-24"]
    assert {z: day.status(z) for z in ("NL", "DK", "ES")} == dict.fromkeys(("NL", "DK", "ES"), "source missing")
    assert {z: day.status(z) for z in ("DE", "AT")} == dict.fromkeys(("DE", "AT"), "consumption missing")


@pytest.mark.parametrize("date", ["2026-12-22", "2026-12-24"])
def test_without_repeats_the_dutch_balance_closes(briefed, cleaned, date):
    before, after = briefed[date], cleaned[date]
    assert before.outflow("NL") / before.inflow("NL") > 1.25
    assert after.outflow("NL") / after.inflow("NL") == pytest.approx(1, abs=0.02)


@pytest.mark.parametrize("date", ["2026-12-22", "2026-12-24"])
@pytest.mark.parametrize(("a", "b"), [("BE", "DE"), ("NL", "DE"), ("BE", "NL"), ("DE", "NL"), ("FR", "BE")])
def test_without_repeats_both_sides_of_a_border_agree(cleaned, date, a, b):
    sent, received = cleaned[date].exits[a].get(b, 0), cleaned[date].entries[b].get(a, 0)
    assert sent == pytest.approx(received, rel=0.03, abs=20)


def test_only_the_netherlands_and_germany_change_much(briefed, cleaned):
    for date in briefed:
        for zone in ("BE", "UK", "FR", "IT"):
            before, after = percent(briefed[date], zone), percent(cleaned[date], zone)
            assert max(abs(before[o] - after[o]) for o in before | after) < 0.1


@pytest.mark.parametrize("date", ["2026-12-22", "2026-12-24"])
def test_published_numbers_are_the_traced_ones(cleaned, date):
    page = build(FROZEN, date)
    for code, zone in page["zones"].items():
        # Origins that together stay below 0.05% would show as 0.0, so they aren't listed.
        assert 0.9995 < sum(r["share"] for r in zone["origins"]) < 1 + 1e-6
        assert sum(r["gwh"] for r in zone["entries"]) == pytest.approx(zone["inflow"]["gwh"], abs=0.3)
        shown = {r["label"]: 100 * r["share"] for r in zone["origins"]}
        for label, origin in (("Norway", "NO"), ("LNG", "lng"), ("Algeria", "DZ")):
            if label in shown:
                assert shown[label] == pytest.approx(percent(cleaned[date], code)[origin])
        for row in zone["origins"] + zone["entries"] + zone["exits"]:
            assert row["prov"] in page["provenance"]


def test_every_country_can_be_drawn():
    page = build(FROZEN, "2026-12-24")
    assert len(page["zones"]) >= 25
    for leg in page["flows"]:
        assert len(leg["path"]) >= 2


def test_german_lng_agrees_with_gie(cleaned):
    """GIE's final figure for 22 December is 400.2 GWh; Mukran counted twice gave 440."""
    assert cleaned["2026-12-22"].entries["DE"]["lng"] == pytest.approx(400.2, rel=0.02)


def test_spain_gets_algerian_gas(briefed, cleaned):
    assert "DZ" not in briefed["2026-12-24"].mixes["ES"].shares
    assert cleaned["2026-12-24"].entries["ES"]["DZ"] == pytest.approx(249.7, abs=0.1)
