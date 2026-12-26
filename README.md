# Upstream

A globe that shows where Europe's energy was really produced. Pick a country and its gas is traced back through every country it passed. The same globe shows flows, power prices, the energy mix, and the power plants that opened and closed since 1950. Trade in oil, LNG and coal, the energy mix and the power plants cover the whole world. `BRIEF.md` is the full plan.

## Open it

```
cd site
npm install
npm run dev
```

Then open the address it prints. `node single-file.mjs upstream.html` packs the site and its data into one file that opens with a double click.

## Refresh the data

```
pip install -e ".[dev]"
python pipeline/run.py                          # everything, about three minutes
python pipeline/run.py prices power             # only these
python pipeline/run.py gas --since 2026-12-11   # older days too
```

The GIE key goes in `.env` as `GIE_API_KEY=...`. If a source is down, its last good data stays and the site says how old it is. To see that happen, block one: `UPSTREAM_BLOCK=smard.de python pipeline/run.py prices`.

To take a source offline, set `"publish": false` in `sources.json` and run the pipeline again.

## Check the numbers

`python -m pytest` runs the solver on known answers, compares the trace with the tables in the brief, and blocks every source in turn.

| File in `pipeline/` | What it does |
|---|---|
| `solver.py` | The mixing equations, for any network |
| `entsog.py`, `gie.py`, `eurostat.py`, `smard.py`, `elia.py`, `portwatch.py`, `gem.py` | One source each |
| `baci.py`, `world.py` | Trade, energy mix and power of every country |
| `countries.py`, `countries.json` | Codes, names and positions of all countries |
| `corrections.py` | Leaves out gas that ENTSOG lists twice, with the evidence for each case |
| `trace.py` | The tracing rules of the brief |
| `publish.py`, `prices.py`, `power.py`, `scenes.py` | Turn the sources into what the site shows |
| `run.py` | Runs all of it and writes `site/public/data/` |
| `shapes.py` | Price zones and pipeline routes; run by hand after a new download (needs shapely) |
| `places.json` | Positions drawn on the globe, each with its source |

## Updates on GitHub

`.github/workflows/update.yml` fetches prices and power every hour and everything twice a day. The results go to the branch `data`. Two settings are needed once:

1. Settings, Secrets and variables, Actions: add `GIE_API_KEY`, and `ENTSOE_TOKEN` when it arrives.
2. Settings, Pages: choose "GitHub Actions" as the source. On a free account this needs a public repository.
