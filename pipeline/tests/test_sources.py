"""Every other source, checked on small examples with answers worked out by hand."""

import pytest

import elia
import eurostat
import gem
import power
import prices
import scenes
import smard


def quarter(t: str, form: str, mw: float) -> dict:
    return {"datetime": t, "fueltypeentsoe": form, "generatedpower": mw}


def border(t: str, area: str, mw: float) -> dict:
    return {"datetime": t, "controlarea": area, "physicalflowatborder": mw}


def test_a_belgian_day_mixes_per_quarter_and_leaves_exports_out():
    times = [f"q{i:03d}" for i in range(96)]
    made = [r for t in times for r in (quarter(t, "Fossil Gas", 300), quarter(t, "Nuclear", 500))]
    flows = [r for t in times for r in (
        border(t, "Netherlands", -200), border(t, "France", 100), border(t, "Germany", 0), border(t, "Luxembourg", 0), border(t, "UnitedKingdom", 0),
    )]  # fmt: skip
    day = elia.build("2026-12-24", flows, made)
    # 1,000 MW comes in, 100 MW leaves again, so 900 MW is used all day.
    assert day["usedTotal"] == pytest.approx(0.9 * 24)
    assert day["used"]["gas"] == pytest.approx(0.27 * 24)
    assert day["used"]["from:NL"] == pytest.approx(0.18 * 24)
    assert day["imports"]["NL"] == pytest.approx(0.2 * 24) and day["exports"]["FR"] == pytest.approx(0.1 * 24)

    gas = {"zones": {"BE": {"origins": [{"label": "Norway", "group": "norway", "share": 0.6}, {"label": "LNG", "group": "lng", "share": 0.4}]}}}
    page = power.build(day, gas)
    assert page["gasShare"] == pytest.approx(0.3)
    assert [r["shareOfPower"] for r in page["behind"]] == pytest.approx([0.18, 0.12])


def test_an_incomplete_belgian_day_is_not_shown():
    assert elia.build("2026-12-24", [], [quarter("q", "Nuclear", 1)]) is None


def test_prices_keep_complete_days_only():
    start = 1798326000000  # 27 December 2026, midnight in Brussels
    points = [[start + i * 900_000, i] for i in range(96)] + [[start + 96 * 900_000, None]]
    days = smard.by_day(points)
    assert list(days) == ["2026-12-27"]
    assert days["2026-12-27"][5] == [75, 5]


def test_price_gaps():
    flat = lambda price: [[15 * i, price] for i in range(96)]  # noqa: E731
    day = prices.build("2026-12-27", {"FR": flat(40.0), "IT_NORD": flat(170.0)})
    assert day["borders"][0]["gap"] == 130 and day["borders"][0]["gaps"] == [130] * 96


def test_the_lng_check_measures_what_would_have_to_move():
    assert eurostat.distance({"US": 0.5, "RU": 0.5}, {"US": 0.2, "RU": 0.5, "QA": 0.3}) == pytest.approx(0.3)


def test_a_planned_closing_year_does_not_close_a_plant():
    unit = {"name": "A", "country": "BE", "form": "gas", "mw": 500.0, "at": (4, 51)}
    built = [unit | {"start": 2000, "closed": False, "end": None}, unit | {"start": 1990, "closed": True, "end": 2010}]
    gas = gem.capacity(built, 2026)["places"]["BE"]["gw"]["gas"]
    at = lambda year: gas[year - gem.FIRST_YEAR]  # noqa: E731
    assert (at(1989), at(1995), at(2009), at(2010), at(2026)) == (0, 0.5, 1.0, 0.5, 0.5)


def test_the_closed_belgian_reactors_are_closed():
    nuclear = gem.capacity([u for u in gem.units() if u["country"] == "BE"], 2026)["places"]["BE"]["gw"]["nuclear"]
    assert nuclear[2026 - gem.FIRST_YEAR] == pytest.approx(2.18, abs=0.02)  # Doel 4 and Tihange 3


def test_every_number_in_a_scene_has_a_source():
    for story in scenes._read(prices.Path(__file__).parents[2] / "site/public/data/scenes.json")["scenes"]:
        for step in story["steps"]:
            named = {part.split("}")[0] for part in step["text"].split("{")[1:]}
            assert named == step["numbers"].keys()
            outside = "".join(part.split("}")[-1] for part in step["text"].split("{"))
            assert not any(c.isdigit() for c in outside), step["text"]
            assert all(n["prov"]["url"].startswith("https://") for n in step["numbers"].values())
