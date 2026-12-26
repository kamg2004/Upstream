"""Where a country's gas was produced: the nine rules of BRIEF.md.

Readings become, for each zone, what starts there, what crosses its borders and
what leaves it. The solver then mixes it all together. Amounts are GWh per gas day.

Origins are written as "NO" for a country the trace stops at, and as
"lng:BE", "storage:FR" or "fields:UK" for gas that starts inside a zone.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field

from entsog import Reading
from solver import Mix, Trail, solve_mix, trace_back

TAP = "TAP"  # Trans Adriatic Pipeline: a zone of its own (rule 1)
TAP_OPERATOR = "AL-TSO-0001"

# Rule 5: the feed doesn't show what is behind these neighbours.
STOPS = {
    "NO": "NO",
    "DZ": "DZ", "TN": "DZ", "MA": "DZ",
    "LY": "LY",
    "RU": "RU", "RS": "RU", "BY": "RU",
    "UA": "UA",
}  # fmt: skip
TURKISH_GAS = {TAP: "AZ", "BG": "RU"}  # by the zone it enters

GAP = 0.10  # rule 8


@dataclass
class Day:
    """Everything known about one gas day."""

    sources: dict[str, dict[str, float]] = field(default_factory=dict)
    flows: dict[tuple[str, str], float] = field(default_factory=dict)
    # Per zone, as the zone's own operators report it where they do.
    entries: dict[str, dict[str, float]] = field(default_factory=dict)
    exits: dict[str, dict[str, float]] = field(default_factory=dict)
    mixes: dict[str, Mix] = field(default_factory=dict)

    def trail(self, zone: str) -> Trail:
        return trace_back(zone, self.sources, self.flows)

    def inflow(self, zone: str) -> float:
        return sum(self.entries.get(zone, {}).values())

    def outflow(self, zone: str) -> float:
        return sum(self.exits.get(zone, {}).values())

    def status(self, zone: str) -> str:
        """Rule 8: does as much leave the zone as comes in?"""
        into, out = self.inflow(zone), self.outflow(zone)
        if out > into * (1 + GAP):
            return "source missing"
        if out < into * (1 - GAP):
            return "consumption missing"
        return "balanced"


def trace(readings: Iterable[Reading]) -> Day:
    inside: dict[tuple[str, str, str], float] = defaultdict(float)
    border: dict[tuple[str, str, str], float] = defaultdict(float)
    for r in readings:
        zone = _zone_of(r)
        if r.gwh is None or zone in STOPS:
            continue
        what = _classify(r)
        if what == "border":
            neighbour = _neighbour_of(r)
            if neighbour and neighbour != zone:
                border[zone, r.direction, neighbour] += r.gwh
        elif what:
            inside[zone, r.direction, what] += r.gwh

    day = Day()
    sources: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    entries: dict[str, dict[str, float]] = defaultdict(dict)
    exits: dict[str, dict[str, float]] = defaultdict(dict)

    for (zone, direction, what), gwh in inside.items():
        if direction == "entry":
            sources[zone][f"{what}:{zone}"] += gwh
            entries[zone][what] = gwh
        else:
            exits[zone][what] = gwh

    pairs = {(z, n) if d == "exit" else (n, z) for z, d, n in border}
    for a, b in pairs:
        out, into = border.get((a, "exit", b)), border.get((b, "entry", a))
        flow = into if into is not None else out  # rule 4
        if a in STOPS or a == "TR":
            sources[b][STOPS.get(a) or TURKISH_GAS.get(b, "TR")] += flow
        elif b not in STOPS and b != "TR":
            day.flows[a, b] = flow
        if b not in STOPS and b != "TR":
            entries[b][a] = flow
        if a not in STOPS and a != "TR":
            exits[a][b] = out if out is not None else flow

    day.sources = {z: dict(v) for z, v in sources.items()}
    day.entries, day.exits = dict(entries), dict(exits)
    day.mixes = solve_mix(day.sources, day.flows)
    return day


def _zone_of(r: Reading) -> str:
    return TAP if r.operator == TAP_OPERATOR else r.country


def _neighbour_of(r: Reading) -> str | None:
    return TAP if r.neighbour_operator == TAP_OPERATOR else r.neighbour


def _classify(r: Reading) -> str | None:
    """Rule 3. None for flows that stay inside one country."""
    entry = r.direction == "entry"
    if "Cross-Border Transmission" in r.kind:
        return "border"
    if "Storage" in r.kind:
        return "storage"
    if "LNG Entry point" in r.kind:
        return "lng" if entry else None
    if "production" in r.kind:
        return "fields" if entry else None
    if entry:
        return None
    if "Distribution" in r.kind:
        return "homes"
    if "Final Consumers" in r.kind:
        name = r.label.lower()
        return "power" if "power" in name or "thermal" in name else "industry"
    return None
