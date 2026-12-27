import { GROUPS } from "../colours";
import { load, loadGas, loadWorld, type At, type GasDay, type Row, type Suppliers, type Tanks, type TrailEnd, type Zone } from "../data";
import type { Dot, Picture } from "../map";
import { DAY, distances, perLight } from "../motion";
import { ageNotes, bars, column, el, longDate, num, pct, sourced, sourceLine, stack, table, type Bar } from "../ui";
import { byName, toCountry, type Mode } from "./mode";

const colour = (r: { group?: Row["group"] }) => (r.group ? GROUPS[r.group].color : undefined);

/** Ends to name: where several of a kind sit close together, only the largest. */
function named(ends: TrailEnd[]): Set<TrailEnd> {
  const out: TrailEnd[] = [];
  for (const e of [...ends].sort((a, b) => b.gwh - a.gwh))
    if (!out.some((o) => o.label === e.label && Math.hypot((o.at[0] - e.at[0]) * 0.6, o.at[1] - e.at[1]) < 2.2)) out.push(e);
  return new Set(out);
}

export function trailPicture(country: string, home: string, zone: Zone | null, open: Set<string>): Picture {
  const inflow = Math.max(zone?.inflow.gwh ?? 1, 1);
  const ends = zone?.trail.ends ?? [];
  const names = named(ends);
  const legs = zone?.trail.legs ?? [];
  const far = distances(legs, home);
  // Every end lies at a landing point or in a country, so the trail reaches it with the nearest of those.
  const places = legs.flatMap((l) => [{ at: l.path[0], back: far.get(l.from) ?? 0 }, { at: l.path.at(-1)!, back: far.get(l.to) ?? 0 }]);
  const gap = (a: At, b: At) => Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1]);
  const back = (at: At) => (places.length ? places.reduce((best, p) => (gap(p.at, at) < gap(best.at, at) ? p : best)).back : 0);
  const dots: Dot[] = ends.map((e) => ({
    at: e.at,
    color: GROUPS[e.group].color,
    radius: 4 + 14 * Math.sqrt(e.gwh / inflow),
    label: names.has(e) ? e.label : undefined,
    // Storage and fields share a country's centre, so one name goes above and one below.
    anchor: e.group === "storage" ? "end" : e.group === "fields" ? "start" : "middle",
    below: e.group === "fields",
    back: back(e.at),
  }));
  return {
    frame: `origins ${country}`,
    fit: zone?.trail.legs.flatMap((l) => l.path),
    chosen: country,
    open,
    scale: 14 / inflow,
    light: perLight(inflow),
    trace: true,
    lines: legs.map((l) => ({
      key: `${l.from}>${l.to}`,
      back: far.get(l.to) ?? 0,
      path: l.path,
      parts: Object.entries(l.by).map(([g, volume]) => ({ color: GROUPS[g as keyof typeof GROUPS].color, volume })),
    })),
    dots,
  };
}

/** Countries that can be opened on a gas day, those without own data included. */
export const gasPlaces = (day: GasDay | null): [string, string][] =>
  day ? [...Object.entries(day.zones).map(([c, z]): [string, string] => [c, z.name]), ...(day.aliases.LU ? [["LU", "Luxembourg"] as [string, string]] : [])].sort(byName) : [];

export const origins: Mode = async ({ view, date, status, sources }) => {
  const [world, day, tanks] = await Promise.all([loadWorld(), date ? loadGas(date) : null, date ? load<Tanks>(`tanks/${date}.json`) : null]);
  const country = toCountry(view.country);
  const places = gasPlaces(day);
  const name = places.find(([c]) => c === country)?.[1] ?? world.countries[country]?.name ?? "This country";
  const zone = day?.zones[day.aliases[country] ?? country] ?? null;
  const picture = trailPicture(country, day?.aliases[country] ?? country, zone, new Set(places.map(([c]) => c)));
  const notes = ageNotes(status, sources, ["gas"]);
  if (!day || !zone) return { picture, places, panel: [el("h2", {}, name), el("p", { class: "empty" }, "No data"), el("p", { class: "note" }, "The daily gas trace covers the countries in ENTSOG's feed, all in or next to Europe. Flows, Mix and Transition cover the rest of the world."), ...notes] };

  const value = (r: Row, text: string, unit: string, what: string) => sourced(day.provenance[r.prov], text, unit, `${what}: ${r.label}`);
  const bar = (r: Row, what: string, share: boolean): Bar => ({
    label: r.label,
    color: colour(r),
    size: r.gwh,
    value: value(r, share ? pct(r.share) : num(r.gwh), share ? "% of inflow" : "GWh", what),
    detail: r.detail,
  });
  const lng = zone.origins.find((r) => r.suppliers);
  const parts: [string, Row[]][] = [["Traced back to", zone.origins], ["Entered through", zone.entries], ["Went to", zone.exits]];
  const own = tanks?.zones[day.aliases[country] ?? country];

  const panel = [
    el("h2", {}, name),
    el("p", { class: "lead" }, sourced(day.provenance[zone.inflow.prov], num(zone.inflow.gwh), "GWh", "Gas that came in"), ` GWh of gas came in on ${longDate(day.date)}`),
    ...notes,
    country in day.aliases ? el("p", { class: "note" }, `${name} shares ${zone.name}'s gas zone, so these are the figures for that zone.`) : "",
    ...zone.notes.map((n) => el("p", { class: "note" }, n)),
    stack(zone.origins.map((r) => ({ color: colour(r) ?? "#7c8184", share: r.share }))),
    el("div", { class: "columns" },
      column("Traced back to", "%", zone.origins.map((r) => bar(r, "Traced back to", true))),
      column("Entered through", "GWh", zone.entries.map((r) => bar(r, "Entered through", false))),
      column("Went to", "GWh", zone.exits.map((r) => bar(r, "Went to", false)))),
    lightNote(perLight(Math.max(zone.inflow.gwh, 1)), "The trail runs back from the country you chose, and the lights on it run forward with the gas."),
    sourceLine(day.provenance.origins),
    lng ? suppliers(day, lng.suppliers!) : "",
    own ? levels(tanks!, own) : el("section", {}, el("h3", {}, "Storage and LNG tanks"), el("p", { class: "none" }, "no data")),
    table(["Name", "Part", "GWh", "% of inflow", "Kind"], [
      ...parts.flatMap(([part, rows]) => rows.map((r) => [r.label, part, num(r.gwh), pct(r.share), day.provenance[r.prov].kind])),
      ...(lng?.suppliers!.rows ?? []).map((r) => [r.label, "LNG produced in", num(r.share * zone.inflow.gwh), pct(r.share), "calculated"]),
    ], 2),
  ];
  return { picture, places, panel: panel.filter((p): p is HTMLElement => p !== "") };
};

/** Says what the moving lights stand for. Hidden while motion is off. */
export const lightNote = (gwh: number, more: string) => el("p", { class: "note moving" },
  `On the globe, each light is ${gwh} GWh and a day passes in ${DAY} seconds, so busier lines carry more lights. All lights move equally fast, because the real speed isn't in the data. ${more}`);

function suppliers(day: GasDay, s: Suppliers): HTMLElement {
  const p = day.provenance[s.prov];
  const month = [...new Set([s.months.at(0), s.months.at(-1)].filter((m): m is string => !!m))].map(longDate).join(" and ");
  return el("section", {},
    el("h3", {}, "Where the LNG was produced", el("span", {}, "% of inflow")),
    bars(s.rows.map((r) => ({ label: r.label, size: r.share, color: r.label === "Origin not reported" ? undefined : GROUPS.lng.color, value: sourced(p, pct(r.share), "% of inflow", `LNG from ${r.label}`) }))),
    month ? el("p", { class: "note" }, `Based on the import statistics for ${month}, the newest available, so not on this day's cargoes.`) : "",
    s.doubtful.length ? el("p", { class: "warn" }, `Read this split with care: the monthly and yearly figures of ${s.doubtful.join(" and ")} name different suppliers.`) : "",
    s.rows.some((r) => r.label === "Origin not reported") ? el("p", { class: "note" }, "“Origin not reported” is LNG that landed in a country whose statistics don't say reliably where it came from, such as Germany and France, or that isn't in Eurostat, such as the UK.") : "",
    sourceLine(p));
}

function levels(tanks: Tanks, z: Tanks["zones"][string]): HTMLElement {
  const rows = ([["Gas storage", "storage", z.storage], ["LNG tanks", "lng", z.lng]] as const).filter(([, , v]) => v);
  return el("section", {},
    el("h3", {}, "Storage and LNG tanks", el("span", {}, "% full")),
    el("ul", {}, ...rows.map(([label, key, v]) => {
      const gauge = el("span", { class: "gauge" }, el("i"));
      (gauge.firstChild as HTMLElement).style.width = `${100 * v!.full}%`;
      (gauge.firstChild as HTMLElement).style.background = GROUPS[key].color;
      const p = tanks.provenance[key];
      const p2 = v!.quality === "estimated" ? { ...p, note: `${p.note} This figure is an estimate.` } : p;
      const moves = "injection" in v!
        ? [["put in", v!.injection], ["taken out", v!.withdrawal]] as const
        : [["sent into the grid", (v as { sendOut: number | null }).sendOut]] as const;
      return el("li", {}, el("span", { class: "label" }, label), sourced(p2, pct(v!.full), "% full", label), gauge,
        el("small", {}, sourced(p2, num(v!.gwh / 1000, v!.gwh < 1e4 ? 1 : 0), "TWh", `${label}, energy held`), " TWh held",
          ...moves.flatMap(([word, gwh]) => (gwh === null ? [] : [", ", sourced(p2, num(gwh), "GWh", `${label}, ${word}`), ` GWh ${word}`]))));
    })),
    sourceLine(...rows.map(([, key]) => tanks.provenance[key])));
}
