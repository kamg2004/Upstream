import { FORM_ORDER, FORMS, GROUPS, type Form } from "../colours";
import { load, type Mix, type MixCountry, type PowerDay } from "../data";
import { play, playButton, stopPlaying } from "../player";
import { ageNotes, bars, button, chart, el, longDate, num, pct, slider, sourced, sourceLine, stack, svg, table } from "../ui";
import { byName, toCountry, type Mode } from "./mode";

/**
 * A ring with one arc per energy form. Sales abroad are below zero and can't be drawn as part of a ring.
 * `old` is the same country's ring from another year; its arcs glide to their new size.
 */
function ring(c: MixCountry, at: number, size: number, old: SVGElement | null): SVGElement {
  const r = 14.5;
  const image = old ?? svg("svg", { viewBox: "0 0 42 42" }, svg("circle", { cx: 21, cy: 21, r: 20, fill: "#14171a" }), svg("circle", { cx: 21, cy: 21, r, fill: "none", stroke: "#42474b" }),
    ...FORM_ORDER.map((f) => svg("circle", { class: "arc", cx: 21, cy: 21, r, fill: "none", stroke: FORMS[f].color, "stroke-width": 9, transform: "rotate(-90 21 21)" })));
  image.style.width = image.style.height = `${size}px`;
  const amount = (f: Form) => Math.max(c.shares[f]?.[at] ?? 0, 0);
  const total = FORM_ORDER.reduce((s, f) => s + amount(f), 0);
  const round = 2 * Math.PI * r;
  let from = 0;
  image.querySelectorAll<SVGCircleElement>(".arc").forEach((arc, i) => {
    const part = total ? (amount(FORM_ORDER[i]) / total) * round : 0;
    const gap = part > 1.6 ? 0.5 : 0;
    arc.style.strokeDasharray = `${part - gap}px ${round - part + gap}px`;
    arc.style.strokeDashoffset = `${-from}px`;
    from += part;
  });
  return image;
}

export const mix: Mode = async ({ view, status, sources, index, change }) => {
  const newest = index.power.at(-1);
  const country = toCountry(view.country);
  const [data, power] = await Promise.all([load<Mix>("mix.json"), country === "BE" && newest ? load<PowerDay>(`power/${newest}.json`) : null]);
  const all = Object.entries(data?.countries ?? {});
  const places = all.map(([c, m]): [string, string] => [c, m.name]).sort(byName);
  // Every year shares one scale, so that a ring grows only when the country used more.
  const largest = Math.max(...all.flatMap(([, m]) => m.total.map((t) => t ?? 0)), 1);
  const count = data?.years.length ?? 0;
  /** The chosen year's place in the list, or null for the newest year each country has. */
  const chosen = data && view.year !== null ? Math.min(Math.max(view.year - data.years[0], 0), count - 1) : null;
  const yearOf = (m: MixCountry) => chosen ?? m.latest;
  const picture = {
    frame: "mix",
    fit: [[-9, 37], [27, 64]] as [number, number][],
    chosen: country,
    open: new Set(places.map(([c]) => c)),
    donuts: all.filter(([, m]) => m.at).map(([code, m]) => {
      const size = 20 + 48 * Math.sqrt((m.total[yearOf(m)] ?? 0) / largest);
      return { code, at: m.at!, name: m.name, draw: (old: SVGElement | null) => ring(m, yearOf(m), size, old) };
    }),
  };
  const notes = ageNotes(status, sources, ["mix"]);
  const m = data?.countries[country];
  if (!data || !m) return { picture, places, panel: [el("h2", {}, "Energy mix"), el("p", { class: "empty" }, "No data"), el("p", { class: "note" }, "Eurostat has no energy balance for this country."), ...notes] };

  const k = yearOf(m);
  const year = String(data.years[k]);
  const start = () => {
    let i = chosen === null || chosen >= count - 1 ? -1 : chosen;
    play(() => {
      // It ends on the newest year of each country, because not all have reported the last one.
      const more = ++i < count - 1;
      change({ year: more ? data.years[i] : null });
      return more;
    }, 600);
  };
  const time = el("div", { class: "timeline four" },
    playButton(start, () => change({})),
    button("Newest", () => { stopPlaying(); change({ year: null }); }, { "aria-pressed": String(chosen === null), class: "chip" }),
    slider("Year", data.years[0], data.years[count - 1], data.years[k], (y) => { stopPlaying(); change({ year: y }); }, String),
    el("output", {}, year));
  if (m.total[k] === null)
    return { picture, places, panel: [el("h2", {}, m.name), el("p", { class: "lead" }, `No data for ${year}`), ...notes, time, el("p", { class: "note" }, "Eurostat has no energy balance for this country in that year. Its ring on the globe stays empty.")] };
  const at = (key: string) => ({ ...data.provenance[key], date: year });
  const forms = data.forms.filter((f) => Math.abs(m.shares[f][k] ?? 0) >= 0.0005).sort((a, b) => m.shares[b][k]! - m.shares[a][k]!);
  const stacked = (Object.keys(FORMS) as Form[]).filter((f) => data.forms.includes(f));
  const older = all.filter(([, c]) => c.latest < data.years.length - 1).map(([, c]) => `${c.name} ${data.years[c.latest]}`);
  const made = m.power;
  const month = made ? { ...data.provenance.power, date: made.month } : null;
  const panel = [
    el("h2", {}, m.name),
    el("p", { class: "lead" }, sourced(at("balance"), num(m.total[k]! / 1000, 0), "TWh", "Gross available energy"), ` TWh of energy in ${year}, for heat, transport, industry and power`),
    time,
    ...notes,
    stack(forms.filter((f) => m.shares[f][k]! > 0).map((f) => ({ color: FORMS[f].color, share: m.shares[f][k]! }))),
    el("section", {}, el("h3", {}, "All energy, by form", el("span", {}, "%")),
      bars(forms.map((f) => ({
        label: f === "imports" && m.shares[f][k]! < 0 ? "Power sold abroad" : FORMS[f].label, color: FORMS[f].color, size: m.shares[f][k]!,
        value: sourced(at("share"), pct(m.shares[f][k]!), "% of all energy", FORMS[f].label),
      }))),
      sourceLine(at("balance"))),
    chart({
      title: `Energy used since ${data.years[0]}`, unit: "TWh", steps: data.years.slice(0, m.latest + 1).map(String), stacked: true, decimals: 0, mark: chosen === null ? undefined : { at: k },
      series: stacked.map((f) => ({ label: FORMS[f].label, color: FORMS[f].color, values: m[f].slice(0, m.latest + 1).map((v) => (v === null ? null : v / 1000)) })), source: at("balance"),
    }),
    power ? kilowattHour(power) : "",
    el("section", {}, el("h3", {}, "Electricity made in the country", el("span", {}, "%")),
      made ? bars(Object.entries(made.shares).filter(([, s]) => s >= 0.0005).sort((a, b) => b[1] - a[1]).map(([f, s]) => ({ label: FORMS[f as Form].label, color: FORMS[f as Form].color, size: s, value: sourced(month!, pct(s), "% of power generated", FORMS[f as Form].label) })))
        : el("p", { class: "none" }, "no data"),
      month ? sourceLine(month) : ""),
    country !== "BE" ? el("p", { class: "note" }, "Tracing a kWh back through the power grid works for Belgium so far. The other countries need ENTSO-E's data.") : "",
    el("p", { class: "note" }, (chosen !== null ? `The rings on the globe show ${year}. An empty ring is a country without data for that year.` : older.length ? `The rings on the globe show ${data.years.at(-1)}, or the newest year a country reported: ${older.join(", ")}.` : "") + " A larger ring is a country that uses more energy."),
    table(["Form", `GWh in ${year}`, "% of all energy"], data.forms.map((f) => [FORMS[f].label, num(m[f][k] ?? 0, 0), pct(m.shares[f][k] ?? 0)])),
  ];
  return { picture, places, panel: panel.filter((x): x is HTMLElement => x !== "") };
};

function kilowattHour(day: PowerDay): HTMLElement {
  const { used, behind } = day.provenance;
  return el("section", { class: "kwh" },
    el("h3", { class: "big" }, "A kWh used in Belgium"),
    el("p", { class: "note" }, `On ${longDate(day.date)}, Belgium used `, sourced(used, num(day.total.gwh), "GWh", "Power used in Belgium"), " GWh of power. It came from:"),
    stack(day.rows.map((r) => ({ color: r.form ? FORMS[r.form].color : FORMS.imports.color, share: r.share }))),
    el("div", { class: "columns two" },
      el("div", {}, el("h3", {}, "Kind of power plant", el("span", {}, "%")),
        bars(day.rows.map((r) => ({ label: r.label, color: r.form ? FORMS[r.form].color : FORMS.imports.color, size: r.share, value: sourced(used, pct(r.share), "% of the power used", r.label) })))),
      el("div", {}, el("h3", {}, "The gas behind it", el("span", {}, "% of the kWh")),
        day.behind.length ? bars(day.behind.map((r) => ({ label: r.label, color: r.group ? GROUPS[r.group].color : undefined, size: r.share, value: sourced(behind, num(100 * r.shareOfPower, 2), "% of the power used", `Gas from: ${r.label}`) }))) : el("p", { class: "none" }, "no data"),
        el("p", { class: "note" }, "The gas-fired part, ", sourced(used, pct(day.gasShare), "% of the power used", "Made in Belgium's gas-fired plants"), "%, split by where Belgium's gas came from that day."))),
    day.rows.some((r) => !r.form) ? el("p", { class: "note" }, "What kind of power plants made the imported part is unknown until ENTSO-E's data is connected. Only gas burned in Belgium is traced here.") : "",
    sourceLine(used, { ...behind, source: "ENTSOG Transparency Platform", url: "https://transparency.entsog.eu" }),
    table(["Origin", "GWh", "% of the kWh"], [...day.rows.map((r) => [r.label, num(r.gwh), pct(r.share)]), ...day.behind.map((r) => [`Gas from: ${r.label}`, num(r.gwh, 2), num(100 * r.shareOfPower, 2)])], 1, "Show the kWh as a table"));
}
