"""Trace mixed flows back to their origins.

Knows nothing about gas. A zone is anything that mixes what flows into it, so
the same function serves gas zones and, later, electricity price zones.

For every zone i, assuming even mixing:

    x_i = (s_i + sum_j F_ji * x_j) / T_i,     T_i = sum(s_i) + sum_j F_ji

    x_i   origin shares of the mix in zone i (one number per origin)
    s_i   what starts in zone i, split by origin
    F_ji  flow from zone j into zone i
    T_i   total inflow of zone i

Multiplying by T_i gives one linear system for all zones, solved for all
origins at once:

    (diag(T) - F^T) X = S
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Mix:
    """Origin shares of one zone, as fractions of its total inflow."""

    shares: dict[str, float]
    unexplained: float
    inflow: float


def solve_mix(
    sources: Mapping[str, Mapping[str, float]],
    flows: Mapping[tuple[str, str], float],
) -> dict[str, Mix]:
    """Origin shares for every zone named in `sources` or `flows`.

    sources[zone][origin] is what starts in the zone; flows[(a, b)] goes from
    a to b. All amounts share one unit and are not negative.

    A zone without any inflow has no known mix, so whatever it passes on is
    unexplained downstream. The same goes for a ring of zones that feed only
    each other: nothing says where that energy started.
    """
    for zone, by_origin in sources.items():
        for origin, amount in by_origin.items():
            _check_amount(amount, f"source {origin} in {zone}")
    for (a, b), amount in flows.items():
        _check_amount(amount, f"flow {a} to {b}")
        if a == b:
            raise ValueError(f"flow from {a} to itself")

    zones = sorted(set(sources) | {z for pair in flows for z in pair})
    origins = sorted({o for by_origin in sources.values() for o in by_origin})
    if not zones:
        return {}
    row = {z: i for i, z in enumerate(zones)}
    col = {o: k for k, o in enumerate(origins)}

    S = np.zeros((len(zones), len(origins)))
    for zone, by_origin in sources.items():
        for origin, amount in by_origin.items():
            S[row[zone], col[origin]] += amount
    F = np.zeros((len(zones), len(zones)))  # F[j, i] = flow from j to i
    for (a, b), amount in flows.items():
        F[row[a], row[b]] += amount

    T = S.sum(axis=1) + F.sum(axis=0)
    known = _fed_by_a_source(S, F)

    # Zones that no source reaches have shares of zero, so they drop out.
    X = np.zeros_like(S)
    if known.any():
        A = np.diag(T[known]) - F[np.ix_(known, known)].T
        X[known] = np.linalg.solve(A, S[known])
    X = np.clip(X, 0.0, 1.0)  # removes rounding noise such as -1e-17

    return {
        zone: Mix(
            shares={o: float(X[i, k]) for o, k in col.items() if X[i, k] > 1e-12},
            unexplained=max(0.0, 1.0 - float(X[i].sum())) if T[i] > 0 else 1.0,
            inflow=float(T[i]),
        )
        for zone, i in row.items()
    }


@dataclass(frozen=True)
class Trail:
    """How the mix of one zone was reached, as fractions of its total inflow.

    A flow inside a loop is counted each time the gas passes, so a flow can add
    up to slightly more than the gas that came by it once.
    """

    sources: dict[tuple[str, str], float]  # (zone, origin) -> fraction
    flows: dict[tuple[str, str], float]  # (from zone, to zone) -> fraction


def trace_back(
    target: str,
    sources: Mapping[str, Mapping[str, float]],
    flows: Mapping[tuple[str, str], float],
) -> Trail:
    """Follow one zone's inflow upstream, through every zone it passed.

    Walks the system of `solve_mix` the other way round. y_i is how much of the
    target's inflow passed through zone i, per unit of zone i's inflow:

        y_i * T_i = [i is the target] + sum_k F_ik * y_k

    A source then supplies y_i * s_i of the target's inflow, and a flow from j
    to i carries y_i * F_ji of it.
    """
    zones = sorted(set(sources) | {z for pair in flows for z in pair})
    row = {z: i for i, z in enumerate(zones)}
    F = np.zeros((len(zones), len(zones)))
    for (a, b), amount in flows.items():
        F[row[a], row[b]] += amount
    S = np.array([sum(sources.get(z, {}).values()) for z in zones], dtype=float)
    T = S + F.sum(axis=0)
    known = _fed_by_a_source(S[:, None], F)

    y = np.zeros(len(zones))
    if target in row and known[row[target]]:
        A = np.diag(T[known]) - F[np.ix_(known, known)]
        start = np.zeros(len(zones))
        start[row[target]] = 1.0
        y[known] = np.linalg.solve(A, start[known])
    y = np.clip(y, 0.0, None)

    return Trail(
        sources={
            (z, o): float(y[row[z]] * amount)
            for z, by_origin in sources.items()
            for o, amount in by_origin.items()
            if y[row[z]] * amount > 1e-12
        },
        flows={
            (a, b): float(y[row[b]] * amount)
            for (a, b), amount in flows.items()
            if y[row[b]] * amount > 1e-12
        },
    )


def _check_amount(amount: float, what: str) -> None:
    if not np.isfinite(amount) or amount < 0:
        raise ValueError(f"{what} is {amount}; amounts must be zero or more")


def _fed_by_a_source(S: np.ndarray, F: np.ndarray) -> np.ndarray:
    """True for each zone that a source reaches, directly or via other zones."""
    reached = S.sum(axis=1) > 0
    while True:
        grown = reached | (F[reached].sum(axis=0) > 0)
        if (grown == reached).all():
            return reached
        reached = grown
