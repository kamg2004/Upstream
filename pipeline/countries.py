"""Every country of the world: its code, name, part of the world, and where to draw it.

`countries.json` is made from Natural Earth, which is in the public domain. After a new
download, run by hand: python pipeline/countries.py ne_10m_admin_0_countries.geojson
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

FILE = Path(__file__).parent / "countries.json"
SOURCE = "https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_0_countries.geojson"
# Codes the site already used before the world was added.
OWN_CODES = {"GB": "UK"}
# Everyday names where Natural Earth has a formal one.
SHORT = {
    "CN": "China", "US": "United States", "NL": "Netherlands", "BS": "Bahamas", "TR": "Turkey", "CZ": "Czechia",
    "CD": "DR Congo", "CG": "Republic of the Congo", "GM": "Gambia", "MK": "North Macedonia", "SZ": "Eswatini",
    "ST": "São Tomé and Príncipe", "CI": "Côte d'Ivoire", "FM": "Micronesia", "PS": "Palestine", "CV": "Cabo Verde",
    "MO": "Macao", "HK": "Hong Kong", "IE": "Ireland", "VI": "US Virgin Islands", "TL": "Timor-Leste",
}  # fmt: skip
# Parts of France and the Netherlands that Natural Earth doesn't list by themselves. The statistics do.
OVERSEAS = {
    "GP": ("GLP", "Guadeloupe", "americas"), "MQ": ("MTQ", "Martinique", "americas"), "GF": ("GUF", "French Guiana", "americas"),
    "RE": ("REU", "Réunion", "africa"), "YT": ("MYT", "Mayotte", "africa"), "BQ": ("BES", "Bonaire, Sint Eustatius and Saba", "americas"),
}  # fmt: skip
# `all` is Europe, as it was before the world was added, so that shared links keep working.
REGIONS = {
    "world": "The whole world", "all": "All of Europe", "africa": "Africa", "americas": "The Americas",
    "asia": "Asia", "oceania": "Oceania",
}  # fmt: skip


def load() -> dict[str, dict]:
    """{"JP": {"iso3": "JPN", "number": "392", "name": "Japan", "region": "asia", "at": [lon, lat]}}"""
    return json.loads(FILE.read_text(encoding="utf-8"))["countries"]


def build(shapes: dict) -> dict:
    found = {}
    # Small islands share a code with the country they belong to; the country itself comes last and stays.
    for p in sorted((f["properties"] for f in shapes["features"]), key=lambda p: p["POP_EST"]):
        code = OWN_CODES.get(p["ISO_A2_EH"], p["ISO_A2_EH"])
        region = {"Europe": "all"}.get(p["REGION_UN"], p["REGION_UN"].lower())
        if code == "-99" or region not in REGIONS:
            continue
        found[code] = {
            "iso3": {"XK": "XKX"}.get(code, p["ISO_A3_EH"]),
            "number": None if p["ISO_N3_EH"] == "-99" else p["ISO_N3_EH"],
            "name": SHORT.get(code, p["NAME_EN"]),
            "region": region,
            "at": [round(p["LABEL_X"], 2), round(p["LABEL_Y"], 2)],
        }
    for code, (iso3, name, region) in OVERSEAS.items():
        found[code] = {"iso3": iso3, "number": None, "name": name, "region": region, "at": None}
    return {"source": SOURCE, "countries": dict(sorted(found.items()))}


if __name__ == "__main__":
    made = build(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
    rows = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in made["countries"].items())
    FILE.write_text(f'{{"source": {json.dumps(SOURCE)}, "countries": {{\n{rows}\n}}}}\n', encoding="utf-8")
    print(len(made["countries"]), "countries")
