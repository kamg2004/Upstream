import { PathLayer } from "@deck.gl/layers";
import { PathStyleExtension } from "@deck.gl/extensions";
import { FLOWS } from "../colours";
import { load, loadGas, loadWorld, type At, type Flow, type Pipeline, type PowerDay, type Ships, type TradeTotals } from "../data";
import { ageNotes, column, el, longDate, num, sourced, sourceLine, table, type Bar } from "../ui";
import { gasPlaces, lightNote } from "./origins";
import { toCountry, type Mode } from "./mode";
import { trade, viewChips } from "./trade";

export const flows: Mode = async (context) => {
  const { view, date, status, sources, change } = context;
  const [world, totals] = await Promise.all([loadWorld(), load<TradeTotals>("trade-totals.json")]);
  if (view.goods) return trade(context);
  const [gas, power, ships, pipes] = await Promise.all([
    date ? loadGas(date) : null,
    date ? load<PowerDay>(`power/${date}.json`) : null,
    load<Ships>("ships.json"),
    load<Pipeline[]>("pipelines.json"),
  ]);
  const daily = gasPlaces(gas);
  const country = toCountry(view.country);
  // The daily flows are European. Anywhere else, Flows shows the yearly trade.
  if (country in world.regions || (country in world.countries && !daily.some(([c]) => c === country))) return trade(context);
  const traders = new Set(totals ? Object.values(totals.goods).flatMap((g) => Object.keys(g)) : []);
  const places: [string, string][] = [
    ...(totals ? [["world", world.regions.world] as [string, string]] : []), ...daily,
    ...Object.entries(world.countries).filter(([c]) => traders.has(c) && !daily.some(([d]) => d === c)).map(([c, w]): [string, string] => [c, w.name]),
  ].sort((a, b) => (a[0] === "world" ? -1 : b[0] === "world" ? 1 : a[1].localeCompare(b[1], "en")));
  const code = country === "LU" ? "BE" : country; // one gas zone
  const name = places.find(([c]) => c === country)?.[1] ?? "This country";
  const touches = (f: Flow, c: string) => f.codes.includes(c);
  const line = (f: Flow, color: string, c: string) => ({ key: `${color} ${f.codes.join(">")}`, path: f.path, parts: [{ color, volume: f.gwh }], faint: !touches(f, c) });
  const lines = [...(gas?.flows ?? []).map((f) => line(f, FLOWS.gas, code)), ...(power?.borders ?? []).map((f) => line(f, FLOWS.power, country))];
  const around = lines.filter((l) => !l.faint).flatMap((l) => l.path);

  const paths = (sketch: boolean) => (pipes ?? []).filter((p) => p.sketch === sketch).flatMap((p) => p.lines);
  const busiest = Math.max(...(ships?.places ?? []).map((p) => p.ships), 1);
  const picture = {
    frame: `flows ${country}`,
    fit: around.length ? around : undefined,
    chosen: country,
    open: new Set(places.map(([c]) => c)),
    lines,
    scale: 0.012,
    light: LIGHT,
    under: [
      new PathLayer<At[]>({ id: "pipes", data: paths(false), getPath: (d) => d, getColor: [92, 97, 101, 130], getWidth: 1, widthUnits: "pixels" }),
      new PathLayer<At[], { getDashArray: [number, number]; dashJustified: boolean }>({
        id: "sketched-pipes", data: paths(true), getPath: (d) => d, getColor: [92, 97, 101, 130], getWidth: 1, widthUnits: "pixels",
        getDashArray: [4, 4], dashJustified: true, extensions: [new PathStyleExtension({ dash: true })],
      }),
    ],
    dots: (ships?.places ?? []).map((p) => ({
      at: p.at, color: FLOWS.ships, radius: 3 + 15 * Math.sqrt(p.ships / busiest), hollow: true, ships: p.ships, label: `${p.name}: ${num(p.ships, p.ships < 10 ? 1 : 0)} a day`,
    })),
  };

  const bar = (f: Flow, from: { provenance: Record<string, Parameters<typeof sourced>[0]> }, label: string, color: string, what: string): Bar => ({
    label, color, size: f.gwh, value: sourced(from.provenance[f.prov], num(f.gwh), "GWh", `${what}, ${f.from} to ${f.to}`),
  });
  const pick = (all: Flow[] | undefined, c: string, end: 0 | 1) => (all ?? []).filter((f) => f.codes[end] === c);
  const block = (title: string, color: string, day: typeof gas | typeof power, all: Flow[] | undefined, c: string, none: string) =>
    el("section", {}, el("h3", { class: "big" }, title),
      day && all?.some((f) => touches(f, c))
        ? el("div", { class: "columns two" },
            column("Came in from", "GWh", pick(all, c, 1).map((f) => bar(f, day, f.from, color, title))),
            column("Went out to", "GWh", pick(all, c, 0).map((f) => bar(f, day, f.to, color, title))))
        : el("p", { class: "none" }, none),
      day && all?.some((f) => touches(f, c)) ? sourceLine(Object.values(day.provenance).find((p) => p.kind === "measured")) : "");

  const kindRow = (kind: string) => (f: Flow) => [`${f.from} to ${f.to}`, kind, num(f.gwh)];
  const panel = [
    el("h2", {}, name),
    viewChips(view, change, true),
    el("p", { class: "lead" }, date ? `What crossed its borders on ${longDate(date)}` : "No data"),
    ...ageNotes(status, sources, ["gas", "power", "ships"]),
    block("Gas by pipeline", FLOWS.gas, gas, gas?.flows, code, "no data"),
    block("Electricity", FLOWS.power, power, power?.borders, country,
      power ? "No data yet. Power flows are connected for Belgium's own borders. The rest of Europe needs ENTSO-E's data." : "no data for this day yet"),
    el("p", { class: "note" }, "On the globe, gas and electricity share one scale: the width is the energy that crossed. Each circle is a chokepoint, larger when more ships pass. The thin grey lines are the gas pipelines themselves, dashed where only a rough route is known."),
    lightNote(LIGHT, "At a chokepoint, each spark is one ship passing. Which way it sailed isn't in the data."),
    ships ? el("section", {},
      el("h3", { class: "big" }, "Ships through chokepoints"),
      el("p", { class: "note" }, `Ships per day, averaged over the week to ${longDate(ships.until)}. Ships sailing dark are missing, because the count relies on their transponders.`),
      column("Tankers", "a day", tops(ships).map((p) => ({ label: p.name, color: FLOWS.ships, size: p.tankers, value: sourced(ships.provenance, num(p.tankers), "tankers a day", p.name) }))),
      table(["Chokepoint", "Tankers a day", "All ships a day"], ships.places.map((p) => [p.name, sourced(ships.provenance, num(p.tankers), "tankers a day", p.name), sourced(ships.provenance, num(p.ships), "ships a day", p.name)]), 1, "Counts for all 28 chokepoints"),
      sourceLine(ships.provenance)) : el("p", { class: "none" }, "Ship counts: no data"),
    table(["Border", "Energy", "GWh"], [...(gas?.flows ?? []).map(kindRow("Gas")), ...(power?.borders ?? []).map(kindRow("Electricity"))], 2, "Show every border as a table"),
    pipes ? sourceLine({ kind: "reported", source: "Pipeline routes: Global Energy Monitor, Global Gas Infrastructure Tracker", url: "https://globalenergymonitor.org/projects/global-gas-infrastructure-tracker/", date: "2026-10" }) : "",
  ];
  return { picture, places, panel: panel.filter((p): p is HTMLElement => p !== "") };
};

const LIGHT = 5; // GWh per light on the lines

/** The straits that matter most for Europe's energy, by name, so that a quiet Hormuz stays in view. */
const FOR_EUROPE = ["Strait of Hormuz", "Suez Canal", "Bab el-Mandeb Strait", "Bosporus Strait", "Gibraltar Strait", "Dover Strait", "Oresund Strait", "Cape of Good Hope"];
const tops = (s: Ships) => s.places.filter((p) => FOR_EUROPE.includes(p.name));
