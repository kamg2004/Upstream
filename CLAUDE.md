# Upstream

A public globe that traces Europe's energy back to where it was produced, and shows the trade, energy mix and power plants of the whole world. The full brief is `BRIEF.md`; read it before starting a step.

## Rules for every session

- Four steps (end of `BRIEF.md`). On 26 December 2026 Kamil asked for steps 2 to 4 in one go. Still waiting for `ENTSOE_TOKEN`: power flows, generation and prices for all of Europe, and tracing electricity beyond Belgium.
- Before writing code against a data source, make one small request and look at the answer. If it differs from the brief, trust the answer and say so.
- No invented or placeholder numbers, not even temporarily. Missing data shows as "no data".
- Every calculation lives in Python (`pipeline/`). The site only formats and draws what the JSON says.
- The site reads only `site/public/data/` and never calls a data source.
- Every published number carries unit, source, date and kind: measured, reported or calculated.
- Movement means flow, width means volume, height means price. Nothing moves or glows for decoration.
- One fixed colour per origin and per energy form, defined only in `site/src/colours.ts`.
- `data/raw/` holds downloads exactly as they arrived. Never edit them.
- ENTSOG: one request at a time, at least five seconds apart, retry on 503. Don't trust `meta.total`.
- ENTSOG lists some gas more than once. Kamil chose on 26 December 2026 to leave those repeats out (`pipeline/corrections.py`), so Germany and the Netherlands differ from the brief's table on purpose. The tests check both versions.
- Keys live in `.env` and GitHub secrets, never in code.
- Don't copy code from Electricity Maps or World Monitor (AGPL). God's Eye View is MIT: reuse is fine, its name and military look are not.

- Show the source under every chart and panel (`sourceLine`) and on the credits page. GIE makes this a condition.
- Scenes: every number in the text is a `{placeholder}` with a source. A test checks it.
- A new job in `pipeline/run.py` names its sources and files, so that the publish switch and the "keep the last good data" rule cover it.

## The whole world

On 26 December 2026 Kamil chose to go beyond Europe, which replaces "leave out other continents" in the brief. Plants, energy mix and yearly trade are worldwide; the daily gas trace, power flows and prices stay European.

- Country codes, names and regions live in `pipeline/countries.json`. The code `all` means Europe, because old links use it.
- Mix: Eurostat where a country reports to it, the EIA everywhere else. The EIA leaves out wood burned in homes, so never mix the two in one series.
- Trade (`pipeline/baci.py`) is in tonnes. Pipeline gas and electricity are left out on purpose: BACI's tonnes for them are wrong or missing. Tonnes that don't fit the price are worked out from the value and marked "calculated".
- The EIA's server refuses our usual User-Agent and accepts Python's own.

## Commands

- Refresh the data: `python pipeline/run.py [jobs]`
- Tests: `python -m pytest`
- Site: `cd site && npm install && npm run dev`
- Production build: `cd site && npm run build`

## Motion

- `site/src/motion.ts` defines what moves. A light on a line is a fixed amount of energy, and a day passes in 12 seconds, so counting lights gives the day's volume. In the yearly trade a light is a fixed number of tonnes and the 12 seconds are the year. Speed is the same everywhere, because it isn't in the data.
- Nothing may move that isn't in the data. If the data lacks something a viewer could read into the motion, such as the direction of ships, the panel says so.
- `still()` covers both the system's setting and the "Pause motion" button. Every new animation has to obey it.
