"""When a source is down, its last good data stays and every other source goes on."""

import json
from datetime import datetime, timezone

import pytest

import run

HOSTS = {
    "entsog": "entsog.eu", "gie": "gie.eu", "eurostat": "ec.europa.eu",
    "smard": "smard.de", "elia": "elia.be", "portwatch": "arcgis.com", "eia": "eia.gov",
}  # fmt: skip


@pytest.fixture
def out(tmp_path, monkeypatch):
    for name, (_, _, files) in run.JOBS.items():
        for pattern in files:
            path = tmp_path / pattern.replace("*", "2026-12-20")
            path.parent.mkdir(exist_ok=True)
            path.write_text(json.dumps({"last": "good", "zones": {}}))
    monkeypatch.setattr(run, "OUT", tmp_path)
    monkeypatch.setenv("GIE_API_KEY", "not-a-real-key")
    return tmp_path


@pytest.mark.parametrize("source", HOSTS)
def test_a_blocked_source_keeps_its_last_good_data(source, out, monkeypatch):
    monkeypatch.setenv("UPSTREAM_BLOCK", HOSTS[source])
    jobs = {}
    for name, (needs, work, files) in run.JOBS.items():
        # The blocked source really tries to fetch. The others answer without a request.
        jobs[name] = (needs, work if needs[0] == source and name != "scenes" else lambda _: "2026-12-25", files)
    monkeypatch.setattr(run, "JOBS", jobs)
    before = {"good": "2026-12-20T06:00:00+00:00", "until": "2026-12-19"}
    (out / "status.json").write_text(json.dumps({name: before for name in jobs}))

    down = [name for name, (needs, *_) in jobs.items() if needs[0] == source and name != "scenes"]
    assert run.run(list(jobs), None) == len(down) > 0
    status = json.loads((out / "status.json").read_text())
    for name, (_, _, files) in jobs.items():
        if name in down:
            assert not status[name]["ok"] and status[name]["good"] == before["good"] and status[name]["until"] == before["until"]
            for pattern in files:
                assert json.loads((out / pattern.replace("*", "2026-12-20")).read_text())["last"] == "good"
        else:
            assert status[name]["ok"] and status[name]["until"] == "2026-12-25"


def test_a_switched_off_source_leaves_the_site(out, monkeypatch):
    off = json.loads(json.dumps(run.SOURCES))
    off["smard"]["publish"] = False
    monkeypatch.setattr(run, "SOURCES", off)
    run.run([], None)
    assert not list(out.glob("prices/*.json"))
    assert "smard" not in json.loads((out / "sources.json").read_text())
    assert json.loads((out / "index.json").read_text())["prices"] == []
    assert list(out.glob("origins/*.json"))


def test_a_late_run_catches_up():
    now = datetime(2026, 12, 27, 8, 30, tzinfo=timezone.utc)
    checked = lambda hour: {"checked": f"2026-12-27T{hour:02d}:00:00+00:00", "until": "2026-12-25"}  # noqa: E731
    status = {name: checked(5) for name in run.JOBS}
    assert run.due(status, now) == ["gas", "tanks", "prices", "power", "scenes"]
    status["gas"]["until"] = "2026-12-26"
    assert run.due(status, now) == ["prices", "power"]
    assert run.due({}, now) == list(run.JOBS)


def test_a_yearly_source_is_asked_weekly_and_sooner_after_a_failure():
    now = run.datetime(2026, 12, 27, 12, tzinfo=run.timezone.utc)
    two_days_ago = {"checked": "2026-12-25T12:00:00+00:00", "ok": True}
    assert "world-mix" not in run.due({"world-mix": two_days_ago}, now)
    assert "world-mix" in run.due({"world-mix": two_days_ago | {"ok": False}}, now)
    assert "world-mix" in run.due({"world-mix": two_days_ago | {"checked": "2026-12-20T12:00:00+00:00"}}, now)
