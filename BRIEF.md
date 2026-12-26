# Upstream: build brief

Read this whole file before you start. Keep it in the repo as `BRIEF.md`, and copy the rules that matter in every session into `CLAUDE.md`.

## What I want

A public website with a globe. You click a European country and see where its energy was really produced, traced back through every country it passed through. The same map shows energy flows, power prices, the energy mix, and how all of that changed over the years. "Upstream" is a working title.

It's for anyone curious about energy, and I'll also show it to employers in the energy sector, so the numbers have to survive an expert checking them. I'd rather have a small app that's right than a big one that's doubtful.

The feel comes from God's Eye View (https://github.com/bilawalsidhu/gods-eye-view): one globe, live data, instant switching between modes. Build this from scratch, because that project is huge and made for tracking planes, ships and cameras. You can read it for ideas and reuse pieces under its MIT licence, but don't use its name or its military look. Don't copy code from Electricity Maps or World Monitor. Both are AGPL, and that licence would then apply to this project too.

## How to work with me

- Build in the four steps near the end. After each step, stop. Show me how to open it, tell me what you couldn't verify, and wait for my go-ahead.
- Before you write code against a data source, make one small request and look at the answer. If it differs from this brief, trust what you see and tell me.
- When data is missing, show "no data". Don't use invented or placeholder numbers, not even temporarily.
- I'm a mechanical engineer and I know Python and MATLAB. Keep every calculation in Python, where I can check it.

## Five modes, one map

1. **Origins.** Click a country and a trail lights up back to every origin. A side panel shows the same thing in three columns: traced back to, entered through, went to.
2. **Flows.** Electricity and gas move along their routes, with ship counts at chokepoints such as Hormuz.
3. **Prices.** Each price zone rises with its day-ahead power price. Borders glow where neighbours' prices differ.
4. **Mix.** Each country's energy by form: gas, oil, coal, nuclear, wind, solar, hydro, biomass.
5. **Transition.** A year slider. Power plants light up when they open and go dark when they close.

## The core: tracing gas to its source

This is what makes the app different, so get it right first. For each gas day it takes two requests to ENTSOG, the European gas grid operators. No key is needed.

- Flows: `https://transparency.entsog.eu/api/v1/operationaldatas?indicator=Physical%20Flow&periodType=day&timezone=CET&from=2026-12-24&to=2026-12-24&limit=-1`
  About 980 rows. `value` is in kWh per day.
- What each point is: `https://transparency.entsog.eu/api/v1/operatorpointdirections?limit=-1`
  Join the two on `operatorKey` + `pointKey` + `directionKey`.

### Rules

1. Each operator belongs to a zone: its `tSOCountry`. The exception is operator `AL-TSO-0001`, the Trans Adriatic Pipeline. Give it its own zone, and treat any point whose `adjacentOperatorKey` is `AL-TSO-0001` as bordering that zone. Otherwise gas from Azerbaijan shows up as Swiss.
2. If a point has several rows, use the one whose `adjacentCountry` differs from `tSOCountry`.
3. Sort the flows by `pointType`, and ignore any type that isn't in this table, because those flows stay inside one country:

   | `pointType` contains | Entry | Exit |
   |---|---|---|
   | `LNG Entry point` | LNG, kept separate per landing country | – |
   | `production` | that country's own fields | – |
   | `Storage` | taken out of storage, origin unknown | put into storage |
   | `Cross-Border Transmission` | from the neighbouring zone | to the neighbouring zone |
   | `Distribution` | – | homes and small firms |
   | `Final Consumers` | – | industry, or power plants if the point's name says so |

4. For a border from A to B, use what B reports coming in. A reported zero counts. Only if B reports nothing for that border, use what A reports going out. This also covers countries with no operator in the feed, such as Switzerland.
5. Stop the trace at these neighbours, because the feed doesn't show what's behind them: Norway; Algeria (also via Tunisia and Morocco); Libya; Russia (also via Serbia and Belarus); Ukraine. Gas from Turkey counts as Azerbaijani when it enters the Trans Adriatic Pipeline and as Russian when it enters Bulgaria.
6. Assume gas mixes evenly within each zone. A zone's origin shares are then the average of everything flowing in, weighted by volume:

   `x_i = (s_i + Σ_j F_ji · x_j) / T_i`

   Here `s_i` is the gas that starts in zone i, split by origin, `F_ji` is the flow from j to i, and `T_i` is the total inflow. Solve all zones together as one linear system.
7. If a zone's shares don't reach 100%, because a zone upstream reports no inflow, show the rest as "unexplained".
8. Compare each zone's inflow with its outflow. If the outflow is more than 10% larger, a source is missing from the feed: mark the country "incomplete" and show the size of the gap. On 24 December that was the case for the Netherlands, Denmark and Spain. If the outflow is far smaller, consumption isn't reported there, as in Germany and Austria. The origins still hold, but say that the destinations are incomplete.
9. Luxembourg shares Belgium's gas zone, so show Belgium's result for it.

### Results to check against

These come from running exactly these rules on 26 December 2026. ENTSOG revises readings for a few days, so within 2 percentage points is fine.

| 24 December 2026, % | Norway | LNG | Storage | Own fields | Other |
|---|---|---|---|---|---|
| Belgium | 55.6 | 37.4 | 0.9 | 0 | UK fields 6.0 |
| UK | 50.7 | 29.9 | 0.2 | 19.2 | – |
| France | 34.7 | 35.6 | 29.1 | 0.6 | – |
| Netherlands | 17.5 | 44.4 | 23.0 | 14.1 | UK fields 0.9 |
| Germany | 65.4 | 25.3 | 4.6 | 1.8 | Dutch fields 2.0, UK fields 0.9 |
| Italy | 0 | 32.0 | 28.0 | 3.3 | Algeria 22.9, Azerbaijan 13.7 |

Belgium that day, in GWh:

- In: Norway pipeline 484.3, UK pipeline 395.2, LNG at Zeebrugge 338.3, France 36.1.
- Out: Germany 757.8, homes and small firms 242.0, Netherlands 123.3, industry 71.5, power plants 26.8, France 16.7.

Second day, Belgium on 22 December: LNG 47.5%, Norway 44.1%, storage 6.5%, UK fields 1.7%.

Also test the solver on a small loop with a known answer. A produces 100 and sends 40 to B. B lands 60 of LNG and sends 20 back to A. A's gas should come out at 89.3% its own and 10.7% LNG, and B's at 35.7% from A and 64.3% LNG.

### ENTSOG quirks

- Several requests within a few seconds get a 503. Send one at a time, at least five seconds apart, and retry.
- The name of the list in the answer changes between calls, for example `operationaldatas` or `operationalData`. Take the first list that isn't `meta`.
- `meta.total` is higher than the number of rows, even when you have all of them. Ignore it.
- The coordinates belong to ENTSOG's own drawing, not to the real world. Look up real positions for the points you draw and save them with their source.
- A day's numbers arrive the next morning, and many are still marked `Provisional`. Fetch the last seven days again on every run.

## Other data sources

| Source | Use it for | How |
|---|---|---|
| GIE | Gas storage and LNG tanks | `https://agsi.gie.eu/api?country=BE&size=30` and `https://alsi.gie.eu/api?country=BE&size=30`. Key in the `x-key` header, at most 60 calls a minute. `full` is in %, `gasInStorage` in TWh, `injection`, `withdrawal` and `sendOut` in GWh per day |
| Eurostat | LNG and oil by partner country, energy balances | `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/{code}?format=JSON&geo=BE`, in JSON-stat format |
| ENTSO-E | Power flows, generation by type, day-ahead prices | Python package `entsoe-py` (needs Python 3.12): `query_crossborder_flows`, `query_generation`, `query_day_ahead_prices`. It also contains map shapes for 43 price zones |
| SMARD | Day-ahead prices without a key. Use it until the ENTSO-E token works, then as a backup | `https://www.smard.de/app/chart_data/{id}/DE/index_quarterhour.json` lists the weekly files. Each one is at `https://www.smard.de/app/chart_data/{id}/DE/{id}_DE_quarterhour_{timestamp}.json` |
| Elia | Belgian power in detail | `https://opendata.elia.be/api/explore/v2.1/catalog/datasets/{id}/records?order_by=datetime%20desc&limit=100` |
| IMF PortWatch | Ships per day through 28 chokepoints, about six days behind | `https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query?where=portname%3D%27Strait%20of%20Hormuz%27&outFields=date,n_tanker,n_total&orderByFields=date%20DESC&resultRecordCount=30&f=json` |
| Global Energy Monitor | Power plants with opening and closing years | A file I download by hand into `data/manual/`. Read its header row first |
| OpenStreetMap grid | High-voltage lines | `lines.csv`, `links.csv` and `buses.csv` from https://zenodo.org/records/18619025, or a newer version if that page links to one |

**Eurostat codes**

- `nrg_ti_gasm`: gas imports per month. `siec=G3200` is LNG, with `unit=MIO_M3`.
- `nrg_ti_gas`: the same per year.
- `nrg_ti_oilm`: oil imports per month. `siec=O4100_TOT` is crude, with `unit=THS_T`.
- `nrg_ti_sff`: coal imports, per year only.
- `nrg_cb_pem`: power generation by fuel per month.
- `nrg_bal_s`: energy balance per year since 1990.

The newest month is often still empty, so step back until there's data.

**SMARD ids:** DE-LU 4169, BE 4996, FR 254, NL 256, AT 4170, CH 259, PL 257, CZ 261, DK1 252, DK2 253, NO2 4997, northern Italy 255, SI 260, HU 262. To check: the averages for 27 December 2026 are €35.0/MWh for DE-LU, €50.5 for BE and €176.6 for northern Italy.

**Elia datasets:** `ods160` is cross-border flow in MW every 15 minutes, where positive means export. `ods124` is the load and geometry of 56 lines. `ods201` is generation by fuel. The last two run most of a day behind.

## Where the data misleads

- **LNG by country.** Eurostat's monthly figures say which country LNG came from, but not reliably for every importer. For France they name almost only Algeria and Nigeria, while the yearly figures for 2024 put the US and Russia first. For Germany they say "not specified". So compare the 2024 monthly sums with the 2024 yearly shares for each importer. I found a gap of 76 points for France, 84 for Germany and 17 for Belgium, and 0 to 1 for Spain, Italy, the Netherlands, Portugal and Greece. Above 25 points, show "LNG, origin not reported". Between 10 and 25, show the split with a warning.
- **Pipeline gas in Eurostat.** The partner is often the neighbour, not the producer. It lists France as a supplier of Belgium, and France produces almost no gas. Use Eurostat for LNG only, and the trace for the rest.
- **Ship counts.** PortWatch counts ships by their transponders, so ships sailing dark are missing. Say so next to the number.

## How it fits together

```
pipeline/          Python: one file per source, trace.py, tests
data/raw/          downloads, untouched, one folder per day
data/manual/       files I download by hand
sources.json       per source: name, link, licence, credit line, how often, publish on/off
site/              TypeScript and Vite
site/public/data/  JSON that the pipeline writes and the site reads
```

- The site only reads files from `site/public/data/` and never calls a data source itself. That keeps the keys private, and an outage at one source can't break the page.
- If a source fails, keep its last good data and show how old it is.
- Every published number carries its unit, source, date and kind: measured (metered by an operator), reported (official statistics) or calculated (by us). Clicking a number shows these.
- Use MapLibre GL JS 6 in globe mode with deck.gl 10, joined by `@deck.gl/maplibre`. Read their current docs first, because these versions may be newer than you know.
- Take country shapes from the `world-atlas` package, so there's no map service or key to manage. Don't add a UI framework unless you can tell me why it's needed.
- Host it on GitHub Pages and run the pipeline with GitHub Actions: gas twice a day, power and prices every hour. Keys live in `.env` on my computer and in GitHub's secrets, never in the code.

## Look and behaviour

- A dark, quiet globe where the data gives the light.
- Movement means flow, width means volume, height means price. Nothing moves or glows for decoration.
- One fixed colour per origin and per energy form, defined in one place and used in every mode.
- Keys 1 to 5 switch modes. The address bar stores the mode, country, date and camera, so I can share any view.
- Every mode has a plain table with the same numbers.
- It works on a phone and by keyboard, and stands still for people who've asked their system for less motion.
- Show the source right under each chart and panel, as well as on a credits page that lists every source with its credit line. GIE makes this a condition for using its data.

## Steps

1. **Origins for a frozen day.** Save the raw ENTSOG answers for 22 and 24 December 2026 in the repo as test data. Build `trace.py` and its tests, then the globe with Origins mode for Belgium, the Netherlands, Germany, France and the UK. Done when the tests match the results above and the page shows the same numbers.
2. **Live gas and prices.** Scheduled fetching, a date picker, every country in the feed, storage and LNG tanks, LNG split by country where the data holds up, and Prices mode. Done when it has updated itself for seven days and keeps working with each source blocked in turn.
3. **Power, and the link to gas.** Flows and Mix modes. Use the same solver for electricity: zones are price zones, sources are generation by type, flows are cross-border flows. Then join the two. For a kWh used in Belgium, show what kind of power plants it came from, and trace the gas-fired part back to its gas origins. Done when Belgian cross-border flows match Elia's `ods160` within 5%.
4. **Transition and guided scenes.** The year slider, plus three scenes that fly the camera through a story: Zeebrugge at New Year 2027, when the EU ban on Russian LNG reaches long-term contracts; tankers through Hormuz before and during the 2026 crisis; and 27 December 2026, when power averaged €35/MWh in Germany and €177 in northern Italy. Done when every number in a scene links to its source.

Leave out for now: other continents, live ship positions, accounts, chat and voice.

## What you get from me

- `ENTSOE_TOKEN` and `GIE_API_KEY` in `.env`. If one is missing, carry on with the sources that work and remind me.
- Before step 4, Global Energy Monitor's Global Integrated Power Tracker file in `data/manual/`. If you need real gas pipeline routes, ask me for their pipeline file too.
- I have permission to publish all these sources, including day-ahead prices. Keep the publish switch in `sources.json` anyway, so I can take one offline quickly.

## Start

Begin with step 1. Make the two ENTSOG requests, tell me in a few lines how you'll build it, then go ahead.
