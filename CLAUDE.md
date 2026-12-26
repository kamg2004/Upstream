# Upstream

A public globe that traces Europe's energy back to where it was produced. The full brief is `BRIEF.md`; read it before starting a step.

## Rules for every session

- Four steps (end of `BRIEF.md`). After each one, stop: show how to open it, say what couldn't be verified, wait for Kamil's go-ahead.
- Before writing code against a data source, make one small request and look at the answer. If it differs from the brief, trust the answer and say so.
- No invented or placeholder numbers, not even temporarily. Missing data shows as "no data".
- Every calculation lives in Python (`pipeline/`). The site only formats and draws what the JSON says.
- The site reads only `site/public/data/` and never calls a data source.
- Every published number carries unit, source, date and kind: measured, reported or calculated.
- Movement means flow, width means volume, height means price. Nothing moves or glows for decoration.
- One fixed colour per origin, defined only in `site/src/origins.ts`.
- `data/raw/` holds downloads exactly as they arrived. Never edit them.
- ENTSOG: one request at a time, at least five seconds apart, retry on 503. Don't trust `meta.total`.
- ENTSOG lists some gas more than once. Kamil chose on 26 December 2026 to leave those repeats out (`pipeline/duplicates.py`), so Germany and the Netherlands differ from the brief's table on purpose. The tests check both versions.
- Keys live in `.env` and GitHub secrets, never in code.
- Don't copy code from Electricity Maps or World Monitor (AGPL). God's Eye View is MIT: reuse is fine, its name and military look are not.

## Commands

- Tests: `python -m pytest`
- Site: `cd site && npm install && npm run dev`
- Production build: `cd site && npm run build`
