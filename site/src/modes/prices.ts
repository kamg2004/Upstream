import { priceColour } from "../colours";
import { load, type PriceDay, type ZoneShapes } from "../data";
import { ageNotes, bars, button, chart, clock, el, longDate, num, slider, sourced, sourceLine, table } from "../ui";
import { play, playButton, playing, stopPlaying } from "../player";
import { DAY } from "../motion";
import { byName, toZone, type Mode } from "./mode";

export const prices: Mode = async ({ view, date, status, sources, change }) => {
  const [day, shapes] = await Promise.all([date ? load<PriceDay>(`prices/${date}.json`) : null, load<ZoneShapes>("price-zones.json")]);
  const zone = toZone(view.country);
  const places = Object.entries(day?.zones ?? {}).map(([c, z]): [string, string] => [c, z.name]).sort(byName);
  const quarter = day && view.quarter !== null && view.quarter < day.times.length ? view.quarter : null;
  const now = (z: { avg: number; points: number[] }) => (quarter === null ? z.avg : z.points[quarter]);
  const of = Object.fromEntries(Object.entries(day?.zones ?? {}).map(([c, z]) => [c, now(z)]));
  const gaps = (day?.borders ?? []).map((b) => ({ ...b, gap: quarter === null ? b.gap : b.gaps[quarter] })).sort((a, b) => b.gap - a.gap);
  const names = shapes && day
    ? Object.entries(day.zones).map(([c, z]) => ({ at: shapes.centres[c], color: "#ffffff", radius: 0, zone: c, label: `€${num(now(z), 0)}` }))
    : [];
  const picture = {
    frame: "prices",
    fit: [[-4, 42], [22, 62]] as [number, number][],
    open: new Set(places.map(([c]) => c)),
    prices: shapes && day ? { shapes, of, gaps } : undefined,
    dots: names,
    glide: playing() && day ? DAY / day.times.length : undefined,
  };
  const notes = ageNotes(status, sources, ["prices"]);
  const chosen = day?.zones[zone];
  if (!day) return { picture, places, panel: [el("h2", {}, "Power prices"), el("p", { class: "empty" }, "No data"), ...notes] };

  const p = quarter === null ? day.provenance.average : day.provenance.price;
  const when = quarter === null ? "on average" : `at ${clock(day.times[quarter])}`;
  const say = (q: number) => clock(day.times[q]);
  const start = () => {
    let q = quarter === null || quarter >= day.times.length - 1 ? -1 : quarter;
    play(() => {
      change({ quarter: ++q });
      return q < day.times.length - 1;
    }, (DAY * 1000) / day.times.length);
  };
  const time = el("div", { class: "timeline four" },
    playButton(start, () => change({}), { "aria-label": playing() ? "Pause" : "Play the day" }),
    button("Day average", () => { stopPlaying(); change({ quarter: null }); }, { "aria-pressed": String(quarter === null), class: "chip" }),
    slider("Time of day", 0, day.times.length - 1, quarter ?? 0, (q) => { stopPlaying(); change({ quarter: q }); }, say),
    el("output", {}, quarter === null ? "" : say(quarter)));
  const panel = [
    el("h2", {}, chosen?.name ?? "Power prices"),
    chosen
      ? el("p", { class: "lead" }, "€", sourced(p, num(now(chosen)), "€/MWh", `${chosen.name}, ${when}`), ` per MWh ${when} on ${longDate(day.date)}`)
      : el("p", { class: "lead" }, `Day-ahead prices for ${longDate(day.date)}. No price data for the chosen country.`),
    ...notes,
    time,
    chosen ? chart({
      title: `Day-ahead price, ${chosen.name}`, unit: "€/MWh", steps: day.times.map(clock),
      series: [{ label: chosen.name, color: "#e6b551", values: chosen.points }],
      mark: quarter === null ? undefined : { at: quarter }, source: day.provenance.price,
    }) : "",
    chosen ? el("p", { class: "note" }, "Lowest ", sourced(day.provenance.price, num(chosen.low[1]), "€/MWh", `Lowest price, ${chosen.name}`), ` at ${clock(chosen.low[0])}, highest `, sourced(day.provenance.price, num(chosen.high[1]), "€/MWh", `Highest price, ${chosen.name}`), ` at ${clock(chosen.high[0])}, Brussels time.`) : "",
    el("section", {}, el("h3", {}, "All price zones", el("span", {}, "€/MWh")),
      bars(Object.values(day.zones).sort((a, b) => now(b) - now(a)).map((z) => ({ label: z.name, size: Math.max(now(z), 0), color: priceColour(now(z)), value: sourced(p, num(now(z)), "€/MWh", `${z.name}, ${when}`) }))),
      sourceLine(p)),
    el("section", {}, el("h3", {}, "Largest steps between neighbours", el("span", {}, "€/MWh")),
      bars(gaps.slice(0, 6).map((g) => ({ label: g.names.join(" and "), size: g.gap, color: "#fff6dc", value: sourced(day.provenance.gap, num(g.gap), "€/MWh", `Price difference, ${g.names.join(" and ")}`) }))),
      sourceLine(day.provenance.gap)),
    el("p", { class: "note" }, "These 14 zones are the ones SMARD publishes. The rest of Europe needs ENTSO-E's data. A block's height is its price; a price below zero lies flat."),
    table(["Zone", "Average", "Lowest", "Highest", ...(quarter === null ? [] : [say(quarter)])], Object.values(day.zones).map((z) => [z.name, num(z.avg), num(z.low[1]), num(z.high[1]), ...(quarter === null ? [] : [num(z.points[quarter])])])),
  ];
  return { picture, places, panel: panel.filter((x): x is HTMLElement => x !== "") };
};
