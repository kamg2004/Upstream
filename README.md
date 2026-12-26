# Upstream

A globe that shows where a European country's gas was really produced, traced back through every country it passed. `BRIEF.md` is the full plan; this is step 1: five countries, two frozen days.

## Open it

```
cd site
npm install
npm run dev
```

Then open the address it prints. `node single-file.mjs upstream.html` packs everything into one file that opens with a double click.

## Check the numbers

```
pip install -e ".[dev]"
python -m pytest
python pipeline/publish.py 2026-12-26 2026-12-22 2026-12-24
```

| File | What it does |
|---|---|
| `pipeline/solver.py` | The mixing equations, for any network |
| `pipeline/entsog.py` | Downloads ENTSOG's answers and joins the two |
| `pipeline/duplicates.py` | Leaves out gas that the feed lists twice, with the evidence for each case |
| `pipeline/trace.py` | The rules of the brief |
| `pipeline/publish.py` | Writes the JSON that the site reads |
| `pipeline/places.json` | Positions drawn on the globe, each with its source |

`publish.py --as-briefed` keeps the repeated readings, which gives the numbers in the brief's table for Germany and the Netherlands.
