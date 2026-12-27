"""Every other source, checked on small examples with answers worked out by hand."""

import pytest

import baci
import countries
import elia
import eurostat
import gem
import power
import prices
import scenes
import smard
import world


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
    places = gem.capacity(built, 2026)["places"]
    gas = places["BE"]["gw"]["gas"]
    at = lambda year: gas[year - gem.FIRST_YEAR]  # noqa: E731
    assert (at(1989), at(1995), at(2009), at(2010), at(2026)) == (0, 0.5, 1.0, 0.5, 0.5)
    assert places["world"] == places["all"] == places["BE"]  # Belgium is all there is, in Europe and in the world
    assert places["BE"]["total"] == gas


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


def test_every_country_has_one_code_and_a_region():
    known = countries.load()
    assert len({c["iso3"] for c in known.values()}) == len(known)
    assert {c["region"] for c in known.values()} == set(countries.REGIONS) - {"world"}


def sold(kind: str, a: str, b: str, dollars: float, tonnes: float | None) -> dict:
    product = {"oil": "270900", "lng": "271111", "coal": "270112"}[kind]
    return {"year": "2024", "exporter": a, "importer": b, "product": product, "value_1000_usd": str(dollars / 1000), "tonnes": "NA" if tonnes is None else str(tonnes)}


def test_tonnes_that_do_not_fit_the_price_are_worked_out_from_the_value():
    usual = [sold("oil", "SAU", "CHN", 600e6, 1e6), sold("oil", "IRQ", "IND", 1200e6, 2e6)]
    found = baci.flows([*usual, sold("oil", "ARE", "THA", 300e6, 50e6), sold("oil", "NGA", "ESP", 60e6, None)])[2024]["oil"]
    assert found["SA", "CN"] == (1.0, False)
    assert found["AE", "TH"] == (pytest.approx(0.5), True)
    assert found["NG", "ES"] == (pytest.approx(0.1), True)


def test_gas_by_pipeline_is_not_counted_as_lng():
    found = baci.flows([sold("lng", "QAT", "CHN", 5e8, 1e6), sold("lng", "IRN", "TUR", 5e8, 1e6), sold("lng", "MOZ", "ZAF", 5e8, 1e6)])
    assert list(found[2024]["lng"]) == [("QA", "CN")]


def test_the_published_trade_agrees_with_known_totals():
    """EIA counted coal by itself, so the two should agree on the largest traders."""
    data = prices.Path(__file__).parents[2] / "site/public/data"
    trade, energy = scenes._read(data / "trade-totals.json"), scenes._read(data / "mix-world.json")
    at = energy["years"].index(2024)
    for code, way in [("ID", "out"), ("AU", "out"), ("RU", "out"), ("ZA", "out"), ("KZ", "out"), ("CN", "in"), ("JP", "in"), ("KR", "in")]:
        ours = trade["goods"]["coal"][code][way][trade["years"].index(2024)]
        assert ours == pytest.approx(energy["coalTrade"][code][way][at], rel=0.1), code


def test_the_regions_add_up_to_the_world():
    found = scenes._read(prices.Path(__file__).parents[2] / "site/public/data/mix-world.json")["countries"]
    parts = [found[r]["total"][-1] for r in countries.REGIONS if r != "world"]
    assert sum(parts) == pytest.approx(found["world"]["total"][-1], rel=0.005)


def test_eia_series_become_a_mix():
    series = lambda product, value: b'{"series_id":"INTL.%s-JPN-QBTU.A","data":[["2024",%f],["2023","NA"]]}\n' % (product, value)  # noqa: E731
    mix = world.read_eia([series(b"44-2", 10.0), series(b"4411-2", 4.0), b'{"category_id":"1"}\n'])[0]
    assert mix["JPN", "total"] == {2024: pytest.approx(2_930_710.7)}
    rows = world._rows({f: mix.get(("JPN", f), {}) for f in [*world.FORMS, "total"]}, [2023, 2024])
    assert rows["total"][0] is None and rows["shares"]["coal"][1] == pytest.approx(0.4) and rows["shares"]["other"][1] == pytest.approx(0.6)
