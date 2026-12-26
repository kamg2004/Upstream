import { GOODS } from "../colours";
import { load, loadGas, loadWorld, type At, type Goods, type Provenance, type TradeTotals, type TradeYear, type WorldMix } from "../data";
import type { Picture } from "../map";
import { DAY, perLight } from "../motion";
import { play, playButton, stopPlaying } from "../player";
import type { View } from "../state";
import { ageNotes, button, chart, column, el, num, pct, slider, sourced, sourceLine, table, type Bar } from "../ui";
import { gasPlaces } from "./origins";
import { toCountry, type Context, type Drawn } from "./mode";

const EIA_LNG = "https://www.eia.gov/todayinenergy/detail.php?id=64844";

/** Europe's daily flows, or one of the goods traded worldwide. `daily` says whether the chosen country has daily flows. */
export function viewChips(view: View, change: Context["change"], daily: boolean): HTMLElement {
  const chip = (label: string, on: boolean, part: Partial<View>) =>
    button(label, () => { stopPlaying(); change(part); }, { class: "chip", "aria-pressed": String(on) });
  const goods = view.goods ?? (daily ? null : "oil");
  return el("div", { class: "chips", role: "group", "aria-label": "What to show" },
    chip("Gas and power by day", !goods, { goods: null, year: null, ...(daily ? {} : { country: "BE" }) }),
    ...(Object.keys(GOODS) as Goods[]).map((g) => chip(`${GOODS[g].label} by year`, goods === g, { goods: g })));
}

/** The shortest way over the globe between two places. Longitudes run on past 180 so that the line never jumps. */
function arc(a: At, b: At): At[] {
  const rad = Math.PI / 180;
  const point = ([lon, lat]: At) => [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)];
  const [p, q] = [point(a), point(b)];
  const angle = Math.acos(Math.min(Math.max(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], -1), 1));
  if (angle < 0.02) return [a, b];
  const steps = Math.ceil(angle / 0.02);
  const out: At[] = [];
  for (let i = 0; i <= steps; i++) {
    const [u, v] = [Math.sin((1 - i / steps) * angle), Math.sin((i / steps) * angle)];
    const [x, y, z] = [0, 1, 2].map((k) => u * p[k] + v * q[k]);
    let lon = Math.atan2(y, x) / rad;
    if (i) lon += 360 * Math.round((out[i - 1][0] - lon) / 360);
    out.push([lon, Math.atan2(z, Math.hypot(x, y)) / rad]);
  }
  return out;
}

export async function trade({ view, date, status, sources, change }: Context): Promise<Drawn> {
  const [world, totals, energy, gas] = await Promise.all([loadWorld(), load<TradeTotals>("trade-totals.json"), load<WorldMix>("mix-world.json"), date ? loadGas(date) : null]);
  const goods = view.goods ?? "oil";
  const { label, color } = GOODS[goods];
  const what = goods === "lng" ? label : label.toLowerCase();
  const chosen = toCountry(view.country);
  const country = chosen in world.regions ? "world" : chosen;
  const daily = gasPlaces(gas).some(([c]) => c === country);
  const name = (code: string) => world.countries[code]?.name ?? world.regions[code] ?? code;
  const codes = new Set(totals ? Object.values(totals.goods).flatMap((g) => Object.keys(g)) : []);
  const places: [string, string][] = [["world", name("world")], ...[...codes].filter((c) => c !== "world").map((c): [string, string] => [c, name(c)]).sort((a, b) => a[1].localeCompare(b[1], "en"))];
  const years = totals?.years ?? [];
  const last = years.at(-1) ?? 0;
  const year = Math.min(Math.max(view.year ?? last, years[0] ?? 0), last);
  const data = totals ? await load<TradeYear>(`trade/${year}.json`) : null;
  const day = data?.goods[goods];

  const whole = country === "world";
  const mine = (day?.flows ?? []).filter(([a, b]) => whole || a === country || b === country);
  const at = (c: string) => world.countries[c]?.at ?? null;
  const drawn = mine.filter(([a, b]) => at(a) && at(b)).slice(0, whole ? day!.drawn : undefined);
  // One scale for all years, so that a line grows only when more was traded.
  const history = totals?.goods[goods][country];
  const most = Math.max(...(history ? years.map((_, i) => (whole ? history.in[i] : history.in[i] + history.out[i])) : []), 0.001);
  const light = perLight(most);
  // The other ends of the lines, largest first. Where several lie close together only the largest gets its name.
  const ends: string[] = [];
  if (!whole) for (const [a, b] of drawn) {
    const end = a === country ? b : a;
    const here = at(end)!;
    const clash = [country, ...ends].some((o) => at(o) && Math.abs(at(o)![1] - here[1]) < 4 && Math.abs(at(o)![0] - here[0]) < 14);
    if (ends.length < 14 && !ends.includes(end) && !clash) ends.push(end);
  }
  const picture: Picture = {
    frame: `trade ${country}`,
    whole: at(country) ?? [65, 25], // above the Gulf and Asia, where most of the trade is
    chosen: whole ? undefined : country,
    open: new Set(places.map(([c]) => c)),
    lines: drawn.map(([a, b, mt]) => ({ key: `trade ${a}>${b}`, exact: true, path: arc(at(a)!, at(b)!), parts: [{ color, volume: mt }] })),
    scale: (whole ? 90 : 18) / most,
    light,
    dots: ends.map((c) => ({ at: at(c)!, color, radius: 3, label: name(c) })),
  };
  const notes = ageNotes(status, sources, ["trade"]);
  const chips = viewChips(view, change, daily);
  if (!totals || !data || !day) return { picture, places, yearly: true, panel: [el("h2", {}, name(country)), chips, el("p", { class: "empty" }, "No data"), ...notes] };

  const start = () => {
    let y = year >= last ? years[0] - 1 : year;
    play(() => {
      change({ year: ++y });
      return y < last;
    }, 1600);
  };
  const time = el("div", { class: "timeline" }, playButton(start, () => change({})), slider("Year", years[0], last, year, (y) => { stopPlaying(); change({ year: y }); }, String), el("output", {}, String(year)));

  const p = data.provenance;
  const prov = (worked: 0 | 1): Provenance => (worked ? p.worked : p.flow);
  const mt = (v: number, from: Provenance, about: string) => sourced(from, num(v, v < 10 ? 1 : 0), "million tonnes", about);
  const here = day.places[country] ?? { in: 0, out: 0, inRest: 0, outRest: 0 };
  const side = (end: 0 | 1): Bar[] =>
    mine.filter((f) => f[1 - end] === country).slice(0, 10)
      .map(([a, b, v, worked]) => ({ label: name(end ? b : a), color, size: v, value: mt(v, prov(worked), `${label}, ${name(a)} to ${name(b)}`) }));
  const top = (way: "in" | "out"): Bar[] => Object.entries(day.places).sort((a, b) => b[1][way] - a[1][way]).slice(0, 10)
    .map(([c, v]) => ({ label: name(c), color, size: v[way], value: mt(v[way], p.total, `${label} ${way === "in" ? "bought" : "sold"} by ${name(c)}`) }));
  const list = (title: string, rows: Bar[]) => (rows.length ? column(title, "million t", rows) : el("div", {}, el("h3", {}, title), el("p", { class: "none" }, "none on record above 0.1 million tonnes")));

  const then = energy?.years.indexOf(year) ?? -1;
  const coal = goods === "coal" && !whole && energy ? energy.coalTrade[country] : undefined;
  const check = (["in", "out"] as const).flatMap((way) => {
    const theirs = coal?.[way][then];
    if (theirs === null || theirs === undefined || Math.max(theirs, here[way]) < 1) return [];
    return [el("p", { class: "note" }, `For comparison, the US Energy Information Administration puts the coal ${way === "in" ? "bought" : "sold"} at `, mt(theirs, { ...energy!.provenance.coal, date: String(year) }, `Coal ${way === "in" ? "imports" : "exports"}, ${name(country)}`), " million tonnes.")];
  });

  const panel = [
    el("h2", {}, name(country)),
    chips,
    whole
      ? el("p", { class: "lead" }, mt(day.total, p.total, `${label} traded worldwide`), ` million tonnes of ${what} crossed a border in ${year}`)
      : el("p", { class: "lead" }, `In ${year}, `, mt(here.in, p.total, `${label} bought`), ` million tonnes of ${what} came in and `, mt(here.out, p.total, `${label} sold`), " went out"),
    time,
    ...notes,
    el("div", { class: "columns two traded" },
      whole ? list("Largest sellers", top("out")) : list("Bought from", side(0)),
      whole ? list("Largest buyers", top("in")) : list("Sold to", side(1))),
    sourceLine(p.flow),
    ...check,
    history ? chart({
      title: whole ? `${label} traded worldwide` : `${label} bought and sold`, unit: "million tonnes", steps: years.map(String), decimals: most < 10 ? 1 : 0, mark: { at: years.indexOf(year) },
      series: whole ? [{ label: "Traded", color, values: history.in }] : [{ label: "Bought", color, values: history.in }, { label: "Sold", color: "#ebebe8", values: history.out }],
      source: { ...totals.provenance },
    }) : "",
    el("p", { class: "note" }, `The width of a line is the tonnes sold in the year. It joins the middles of two countries, so it is not the way the ${what} travelled.${whole ? ` The globe shows the ${drawn.length} largest flows, together `: ""}`,
      ...(whole ? [sourced(p.total, pct(day.drawnShare), "% of the trade", "Share of the trade that is drawn"), "% of the trade."] : [])),
    el("p", { class: "note moving" }, `Each light is ${+light.toPrecision(1)} million tonnes, and the year passes in ${DAY} seconds. All lights move equally fast, because the real speed isn't in the data.`),
    el("p", { class: "note" }, "Based on customs declarations. A cargo that was declared under another country, or not at all, is missing here. That can make sales by countries under sanctions look too small."),
    goods === "lng" ? el("p", { class: "note" }, "Gas by pipeline is left out, because its tonnes aren't reliable in this source. US exports come out lower here than ", el("a", { href: EIA_LNG, target: "_blank", rel: "noopener" }, "the US's own count"), ".") : "",
    goods === "coal" ? el("p", { class: "note" }, "Coal here is hard coal and lignite. Coke and briquettes are left out.") : "",
    mine.some((f) => f[3]) ? el("p", { class: "note" }, "Where the declared tonnes don't fit the declared value, they are worked out from the value. Those numbers say “calculated” when you press them.") : "",
    table(["From", "To", "Million tonnes", "Kind"], mine.slice(0, whole ? 200 : undefined).map(([a, b, v, worked]) => [name(a), name(b), num(v), prov(worked).kind]), 2, whole ? "Show the 200 largest flows as a table" : "Show every flow as a table"),
    !whole && here.inRest + here.outRest > 0.05 ? el("p", { class: "note" }, "Flows below 0.1 million tonnes aren't listed one by one. Together they add ", mt(here.inRest, p.total, "Small purchases"), " million tonnes bought and ", mt(here.outRest, p.total, "Small sales"), " sold.") : "",
  ];
  return { picture, places, yearly: true, panel: panel.filter((x): x is HTMLElement => x !== "") };
}
