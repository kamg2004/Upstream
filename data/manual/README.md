# Files that are downloaded by hand

`baci_energy.csv.gz` holds the oil, LNG and coal rows of CEPII's BACI, HS17, release 202601, for 2017 to 2024. Values are untouched; only the country codes are spelled out. Made with `python pipeline/baci.py BACI_HS17_V202601.zip`. Licence: Etalab Open Licence 2.0. The rest comes from Global Energy Monitor.

## Global Energy Monitor

Taken from `gem-data.zip`, downloaded on 26 December 2026. These are the parts Upstream needs. The values are GEM's own; only unused columns and map detail were cut.

| File | What it holds | Release |
|---|---|---|
| `gem_power_plants.csv.gz` | 183,404 power plant units worldwide, 18 of the 54 columns | Global Integrated Power Tracker, September 2026 |
| `gem_gas_pipelines_europe.geojson` | 1,195 gas pipelines that touch the area 25°W to 50°E, 28°N to 75°N, with routes simplified to about 100 m | Global Gas Infrastructure Tracker, October 2026 |
| `GEM-GGIT-LNG-Terminals-2026-10 v2.xlsx` | LNG terminals worldwide with coordinates, unchanged | Global Gas Infrastructure Tracker, October 2026 |
| `corrections.csv` | Status and closing year to apply on top of the power plant file, matched on `GEM unit/phase ID` | Added by hand, with a source per row |

Licence: CC BY 4.0. Credit lines:

- Global Energy Monitor, Global Integrated Power Tracker, September 2026 release.
- Global Energy Monitor, Global Gas Infrastructure Tracker, October 2026 release.

## Read this before using them

- `Retired year` is often only a plan: 11,306 units have a year after 2026. A unit is closed only when its `Status` is `retired`.
- `Start year` can also be a plan. Show a plant as open only when its `Status` is `operating`, `mothballed` or `retired`.
- In Europe, 7,578 operating units have no start year. They are 46.5 of 1,329 GW. List them as "opening year unknown" and don't guess one. Another 48 closed units have no closing year.
- Doel 1, Doel 2 and Tihange 1 are listed as operating, but they closed in 2025. `corrections.csv` fixes this. As a check, Elia's nuclear output of 2,083 MW on 26 December 2026 fits the two reactors that are left.
- 198 pipeline routes are straight lines or sketches (`RouteAccuracy` starts with "very low"). Draw them dashed. Another 135 European pipelines have no route in GEM, so they are missing here.
