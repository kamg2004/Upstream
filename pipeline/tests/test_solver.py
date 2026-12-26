import pytest
from solver import solve_mix, trace_back


def test_loop_from_the_brief():
    """A makes 100 and sends 40 to B; B lands 60 of LNG and sends 20 back."""
    mix = solve_mix({"A": {"A fields": 100}, "B": {"LNG": 60}}, {("A", "B"): 40, ("B", "A"): 20})
    assert mix["A"].shares == pytest.approx({"A fields": 0.893, "LNG": 0.107}, abs=5e-4)
    assert mix["B"].shares == pytest.approx({"A fields": 0.357, "LNG": 0.643}, abs=5e-4)
    assert mix["A"].inflow == 120
    assert mix["B"].inflow == 100


def test_shares_and_unexplained_add_up_to_one():
    mix = solve_mix(
        {"A": {"own": 3.0}, "B": {"LNG": 1.0}},
        {("A", "B"): 2, ("B", "C"): 1, ("C", "A"): 0.5, ("silent", "C"): 1},
    )
    for zone in "ABC":
        assert sum(mix[zone].shares.values()) + mix[zone].unexplained == pytest.approx(1)


def test_zone_without_inflow_makes_its_gas_unexplained_downstream():
    mix = solve_mix({"B": {"LNG": 30}}, {("silent", "B"): 10})
    assert mix["B"].shares == pytest.approx({"LNG": 0.75})
    assert mix["B"].unexplained == pytest.approx(0.25)
    assert mix["silent"].unexplained == 1
    assert mix["silent"].inflow == 0


def test_ring_that_no_source_reaches_is_unexplained():
    mix = solve_mix({"C": {"LNG": 10}}, {("A", "B"): 5, ("B", "A"): 5, ("B", "C"): 10})
    assert mix["A"].unexplained == 1
    assert mix["C"].shares == pytest.approx({"LNG": 0.5})


def test_every_unit_that_starts_somewhere_is_accounted_for():
    """What leaves the system carries exactly what the sources put in."""
    sources = {"A": {"own": 100}, "B": {"LNG": 60}, "C": {"storage": 15}}
    flows = {("A", "B"): 40, ("B", "A"): 20, ("B", "C"): 50, ("C", "A"): 5}
    mix = solve_mix(sources, flows)
    left = {"own": 0.0, "LNG": 0.0, "storage": 0.0}
    for zone, m in mix.items():
        used = m.inflow - sum(v for (a, _), v in flows.items() if a == zone)
        for origin, share in m.shares.items():
            left[origin] += share * used
    assert left == pytest.approx({"own": 100, "LNG": 60, "storage": 15})


@pytest.mark.parametrize("bad", [-1, float("nan"), float("inf")])
def test_impossible_amounts_are_refused(bad):
    with pytest.raises(ValueError):
        solve_mix({"A": {"own": bad}}, {})


def test_nothing_in_nothing_out():
    assert solve_mix({}, {}) == {}


def test_trail_ends_at_the_same_origins_as_the_mix():
    sources = {"A": {"own": 100}, "B": {"LNG": 60}, "C": {"storage": 15}}
    flows = {("A", "B"): 40, ("B", "A"): 20, ("B", "C"): 50, ("silent", "C"): 5}
    mix = solve_mix(sources, flows)
    for zone in "ABC":
        trail = trace_back(zone, sources, flows)
        ends = {origin: share for (_, origin), share in trail.sources.items()}
        assert ends == pytest.approx(mix[zone].shares)
        assert sum(ends.values()) + trail.flows.get(("silent", "C"), 0) == pytest.approx(1)


def test_trail_leaves_out_what_went_elsewhere():
    trail = trace_back("B", {"A": {"own": 10}}, {("A", "B"): 4, ("A", "C"): 6})
    assert trail.flows == pytest.approx({("A", "B"): 1})
