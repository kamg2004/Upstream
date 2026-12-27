import { ScatterplotLayer } from "@deck.gl/layers";
import { FORMS, rgb, type Form } from "../colours";
import { load, loadWorld, type Capacity, type Plants } from "../data";
import { play, playButton, stopPlaying } from "../player";
import { ageNotes, bars, chart, el, longDate, num, slider, sourced, sourceLine, table } from "../ui";
import { lookAt, toCountry, withRegions, type Mode } from "./mode";

const FIRST = 1950;
const RINGED = 20; // MW; ringing every small solar park would hide the map
export const transition: Mode = async ({ view, status, sources, change }) => {
  const [plants, capacity, world] = await Promise.all([load<Plants>("plants.json"), load<Capacity>("capacity.json"), loadWorld()]);
  const last = capacity?.years.at(-1) ?? new Date().getFullYear();
  const year = Math.min(Math.max(view.year ?? last, FIRST), last);
  const country = toCountry(view.country);
  const places = withRegions(world, Object.keys(capacity?.places ?? {}));
  const place = capacity?.places[country] ? country : "all";

  const open: number[] = [];
  const opening: number[] = [];
  const closing: number[] = [];
  const changed: number[] = [];
  if (plants)
    for (let i = 0; i < plants.mw.length; i++) {
      if (plants.start[i] === year || plants.end[i] === year) changed.push(i); // largest first
      if (plants.end[i] === year && plants.start[i] < year) closing.push(i);
      if (plants.start[i] === year && plants.end[i] !== year) opening.push(i);
      else if (plants.start[i] <= year && (!plants.end[i] || plants.end[i] > year)) open.push(i);
    }
  const layer = (id: string, data: number[], fill: boolean, size = 1, opacity = 1) => new ScatterplotLayer<number>({
    id, data, opacity,
    radiusScale: size,
    getPosition: (i) => [plants!.lon[i], plants!.lat[i], 1500],
    getRadius: (i) => (place === "world" ? 0.5 + 0.09 * Math.sqrt(plants!.mw[i]) : 1 + 0.2 * Math.sqrt(plants!.mw[i])) + (fill ? 0 : 2),
    updateTriggers: { getRadius: place === "world" },
    radiusUnits: "pixels",
    filled: fill,
    stroked: !fill,
    getFillColor: (i) => [...rgb(FORMS[plants!.forms[plants!.form[i]]].color), 215],
    getLineColor: (i) => (plants!.end[i] === year ? [120, 126, 130] : [255, 255, 255]),
    getLineWidth: 1,
    lineWidthUnits: "pixels",
  });
  const steady = plants && layer("plants", open, true);
  const ringed = plants ? changed.filter((i) => plants.mw[i] >= RINGED) : [];
  const wide = place in world.regions;
  const inside = (i: number) => {
    const code = plants!.countries[plants!.country[i]];
    return place === "world" || code === place || world.countries[code]?.region === place;
  };
  const look = lookAt(world, place);
  const picture = {
    frame: `transition ${look.region}`,
    fit: look.fit,
    whole: look.whole,
    chosen: wide ? undefined : place,
    open: new Set(places.map(([c]) => c)),
    // Opening plants light up under a ring that closes in on them; closing plants fade out.
    changes: plants ? {
      key: String(year),
      layers: (done: number) => [
        steady!,
        layer("closing", closing, true, 1, 1 - done),
        layer("opening", opening, true, done),
        layer("changes", ringed, false, 1 + 2 * (1 - done), 0.25 + 0.75 * done),
      ],
    } : undefined,
  };
  const notes = ageNotes(status, sources, []);
  if (!capacity || !plants) return { picture, places, panel: [el("h2", {}, "Transition"), el("p", { class: "empty" }, "No data"), ...notes] };

  const here = capacity.places[place];
  const gw = (f: Form) => here.gw[f] ?? here.total.map(() => 0);
  const p = capacity.provenance;
  const at = year - capacity.years[0];
  const name = world.regions[place] ?? world.countries[place].name;
  const end = year === last ? `in ${longDate(p.date)}` : `at the end of ${year}`; // the list was made during its last year
  const forms = capacity.forms.filter((f) => gw(f)[at] >= 0.05).sort((a, b) => gw(b)[at] - gw(a)[at]);
  const events = (key: "start" | "end") => changed.filter((i) => plants[key][i] === year && inside(i)).slice(0, 6);
  const list = (title: string, key: "start" | "end") => el("div", {}, el("h3", {}, title, el("span", {}, "MW")),
    bars(events(key).map((i) => ({ label: plants.name[i], color: FORMS[plants.forms[plants.form[i]]].color, size: plants.mw[i], value: sourced({ ...p, kind: "reported", note: "Units of one plant with the same years are added up." }, num(plants.mw[i], 0), "MW", plants.name[i]) }))));

  const start = () => {
    let y = year >= last ? FIRST - 1 : year;
    play(() => {
      change({ year: ++y });
      return y < last;
    }, 450);
  };

  const panel = [
    el("h2", {}, name),
    el("p", { class: "lead" }, sourced(p, num(here.total[at]), "GW", `Power plants open ${end}`), ` GW of power plants ${end}`),
    el("div", { class: "timeline" }, playButton(start, () => change({}), {}), slider("Year", FIRST, last, year, (y) => { stopPlaying(); change({ year: y }); }, String), el("output", {}, String(year))),
    ...notes,
    chart({ title: "Power plants open at the end of each year", unit: "GW", steps: capacity.years.map(String), stacked: true, mark: { at }, series: capacity.forms.map((f) => ({ label: FORMS[f].label, color: FORMS[f].color, values: gw(f) })), source: p }),
    el("section", {}, el("h3", {}, `Open ${end}`, el("span", {}, "GW")),
      bars(forms.map((f) => ({ label: FORMS[f].label, color: FORMS[f].color, size: gw(f)[at], value: sourced(p, num(gw(f)[at]), "GW", FORMS[f].label) }))), sourceLine(p)),
    el("section", {}, el("h3", { class: "big" }, `What changed in ${year}${year === last ? `, up to ${longDate(p.date)}` : ""}`),
      el("p", { class: "note" }, sourced(p, num(here.opened[at], 2), "GW", `Opened in ${year}`), " GW opened and ", sourced(p, num(here.closed[at], 2), "GW", `Closed in ${year}`), " GW closed. The largest:"),
      el("div", { class: "columns two" }, list("Opened", "start"), list("Closed", "end")), sourceLine(p)),
    el("p", { class: "note" }, `Plants of ${RINGED} MW or more get a white ring in the year they open and a grey ring in the year they close.`),
    here.noStart >= 0.005 ? el("p", { class: "note" }, sourced(p, num(here.noStart), "GW", "Open, opening year unknown"), " GW is in use but has no known opening year, so it is missing from the map, the chart and these totals.") : "",
    el("p", { class: "note" }, "Rooftop solar and many small plants aren't in this list, so recent years are less complete for solar and wind."),
    table(["Form", ...[1990, 2010, year].map((y) => `GW, ${y}`)], capacity.forms.map((f) => [FORMS[f].label, ...[1990, 2010, year].map((y) => num(gw(f)[y - capacity.years[0]]))])),
  ];
  return { picture, places, panel: panel.filter((x): x is HTMLElement => x !== "") };
};
