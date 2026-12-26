"""Readings in the ENTSOG feed that count the same gas twice.

Pipelines shared by several operators, and virtual points that sit on top of
real ones, put the same gas in the feed more than once. Adding them all up
triples the Norwegian gas landing at Dornum, for example.

Only duplicates that can be shown from the feed itself are removed:

1. ENTSOG names the twin (`same_as`) and the two readings agree.
2. The pairs below, checked on 22 and 24 December 2026.
"""

from __future__ import annotations

from collections.abc import Iterable

from entsog import Reading

# (operator/point to drop, direction): (operator/point that covers it, evidence)
KNOWN = {
    ("DE-TSO-0009/ITP-00525", "entry"): (
        "DE-TSO-0009/ITP-00126",
        "Dornum GASPOOL and Dornum / NETRA: one operator, one landing, the same reading to the kWh",
    ),
    ("DE-TSO-0004/ITP-00083", "entry"): (
        "DE-TSO-0004/ITP-00540",
        "Medelsheim is the pipe behind VIP France - Germany; same operator, same reading",
    ),
    ("DE-TSO-0004/ITP-00056", "exit"): (
        "DE-TSO-0009/ITP-00539",
        "Oberkappel is the pipe behind VIP Oberkappel; Austria reports the gas once",
    ),
    ("DE-TSO-0002/ITP-00026", "entry"): (
        "DE-TSO-0002/ITP-10010",
        "VIP TTF-THE-L is Zevenaar plus Winterswijk, as the Dutch side shows (134.8 + 25.4 = 160.2)",
    ),
    ("NL-TSO-0001/ITP-10010", "exit"): (
        "NL-TSO-0001/ITP-00259",
        "VIP TTF-THE-L is Zevenaar plus Winterswijk (134.8 + 25.4 = 160.2)",
    ),
    ("NL-TSO-0001/ITP-10012", "exit"): (
        "NL-TSO-0001/ITP-00169",
        "VIP TTF-THE-H is Bocholtz plus Oude Statenzijl, net (275.6 + 195.0 + 48.8 - 61.4 = 458.1)",
    ),
    ("NL-TSO-0001/ITP-00101", "entry"): (
        "NL-TSO-0001/ITP-00555",
        "VIP BENE is Zelzate less Zandvliet and 's Gravenvoeren (176.3 - 28.0 - 25.0 = 123.3), as Belgium reports",
    ),
    ("NL-TSO-0001/ITP-00088", "exit"): ("NL-TSO-0001/ITP-00555", "Zandvliet H is netted in VIP BENE"),
    ("NL-TSO-0001/ITP-00258", "exit"): ("NL-TSO-0001/ITP-00555", "'s Gravenvoeren is netted in VIP BENE"),
}


def without_duplicates(readings: Iterable[Reading]) -> list[Reading]:
    readings = list(readings)
    gwh = {(f"{r.operator}/{r.point}", r.direction): r.gwh for r in readings}

    def counted_elsewhere(r: Reading) -> bool:
        if r.gwh is None:
            return False
        known = KNOWN.get((f"{r.operator}/{r.point}", r.direction))
        # A virtual point can report its net flow in either direction.
        if known and any(gwh.get((known[0], d)) is not None for d in ("entry", "exit")):
            return True
        twin = gwh.get((r.same_as, r.direction)) if r.same_as else None
        return twin is not None and abs(twin - r.gwh) <= max(0.02 * r.gwh, 0.5)

    return [r for r in readings if not counted_elsewhere(r)]
