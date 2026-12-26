import { FORMS, GROUPS, type Form } from "../colours";
import { load, type Mix, type MixCountry, type PowerDay } from "../data";
import { ageNotes, bars, chart, el, longDate, num, pct, sourced, sourceLine, stack, svg, table } from "../ui";
import { byName, toCountry, type Mode } from "./mode";

/** A ring with one arc per energy form. Sales abroad are below zero and can't be drawn as part of a ring. */
function ring(c: MixCountry, size: number): SVGElement {
  const forms = (Object.keys(FORMS) as Form[]).filter((f) => (c.shares[f]?.[c.latest] ?? 0) > 0);
  const total = forms.reduce((s, f) => s + c.shares[f][c.latest]!, 0);
  const image = svg("svg", { width: size, height: size, viewBox: "0 0 42 42" }, svg("circle", { cx: 21, cy: 21, r: 20, fill: "#14171a" }));
  const r = 14.5;
  const round = 2 * Math.PI * r;
  let at = 0;
  for (const f of forms) {
    const part = (c.shares[f][c.latest]! / total) * round;
    const gap = part > 1.6 ? 0.5 : 0;
    image.append(svg("circle", { cx: 21, cy: 21, r, fill: "none", stroke: FORMS[f].color, "stroke-width": 9, "stroke-dasharray": `${part - gap} ${round - part + gap}`, "stroke-dashoffset": -at, transform: "rotate(-90 21 21)" }));
    at += part;
  }
  return image;
}

export const mix: Mode = async ({ view, status, sources, index }) => {
  const newest = index.power.at(-1);
  const country = toCountry(view.country);
  const [data, power] = await Promise.all([load<Mix>("mix.json"), country === "BE" && newest ? load<PowerDay>(`power/${newest}.json`) : null]);
  const all = Object.entries(data?.countries ?? {});
  const places = all.map(([c, m]): [string, string] => [c, m.name]).sort(byName);
  const largest = Math.max(...all.map(([, m]) => m.total[m.latest] ?? 0), 1);
  const picture = {
    frame: "mix",
    fit: [[-9, 37], [27, 64]] as [number, number][],
    chosen: country,
    open: new Set(places.map(([c]) => c)),
    donuts: all.filter(([, m]) => m.at).map(([code, m]) => {
      const size = 20 + 48 * Math.sqrt((m.total[m.latest] ?? 0) / largest);
      return { code, at: m.at!, size, name: m.name, image: ring(m, size) };
    }),
  };
  const notes = ageNotes(status, sources, ["mix"]);
  const m = data?.countries[country];
  if (!data || !m) return { picture, places, panel: [el("h2", {}, "Energy mix"), el("p", { class: "empty" }, "No data"), el("p", { class: "note" }, "Eurostat has no energy balance for this country."), ...notes] };

  const year = String(data.years[m.latest]);
  const at = (key: string) => ({ ...data.provenance[key], date: year });
  const forms = data.forms.filter((f) => Math.abs(m.shares[f][m.latest] ?? 0) >= 0.0005).sort((a, b) => m.shares[b][m.latest]! - m.shares[a][m.latest]!);
  const stacked = (Object.keys(FORMS) as Form[]).filter((f) => data.forms.includes(f));
  const older = all.filter(([, c]) => c.latest < data.years.length - 1).map(([, c]) => `${c.name} ${data.years[c.latest]}`);
  const made = m.power;
  const month = made ? { ...data.provenance.power, date: made.month } : null;
  const panel = [
    el("h2", {}, m.name),
    el("p", { class: "lead" }, sourced(at("balance"), num(m.total[m.latest]! / 1000, 0), "TWh", "Gross available energy"), ` TWh of energy in ${year}, for heat, transport, industry and power`),
    ...notes,
    stack(forms.filter((f) => m.shares[f][m.latest]! > 0).map((f) => ({ color: FORMS[f].color, share: m.shares[f][m.latest]! }))),
    el("section", {}, el("h3", {}, "All energy, by form", el("span", {}, "%")),
      bars(forms.map((f) => ({
        label: f === "imports" && m.shares[f][m.latest]! < 0 ? "Power sold abroad" : FORMS[f].label, color: FORMS[f].color, size: m.shares[f][m.latest]!,
        value: sourced(at("share"), pct(m.shares[f][m.latest]!), "% of all energy", FORMS[f].label),
      }))),
      sourceLine(at("balance"))),
    chart({
      title: `Energy used since ${data.years[0]}`, unit: "TWh", steps: data.years.slice(0, m.latest + 1).map(String), stacked: true, decimals: 0,
      series: stacked.map((f) => ({ label: FORMS[f].label, color: FORMS[f].color, values: m[f].slice(0, m.latest + 1).map((v) => (v === null ? null : v / 1000)) })), source: at("balance"),
    }),
    power ? kilowattHour(power) : "",
    el("section", {}, el("h3", {}, "Electricity made in the country", el("span", {}, "%")),
      made ? bars(Object.entries(made.shares).filter(([, s]) => s >= 0.0005).sort((a, b) => b[1] - a[1]).map(([f, s]) => ({ label: FORMS[f as Form].label, color: FORMS[f as Form].color, size: s, value: sourced(month!, pct(s), "% of power generated", FORMS[f as Form].label) })))
        : el("p", { class: "none" }, "no data"),
      month ? sourceLine(month) : ""),
    country !== "BE" ? el("p", { class: "note" }, "Tracing a kWh back through the power grid works for Belgium so far. The other countries need ENTSO-E's data.") : "",
    older.length ? el("p", { class: "note" }, `The rings on the globe show ${data.years.at(-1)}, or the newest year a country reported: ${older.join(", ")}. A larger ring is a country that uses more energy.`) : "",
    table(["Form", `GWh in ${year}`, "% of all energy"], data.forms.map((f) => [FORMS[f].label, num(m[f][m.latest] ?? 0, 0), pct(m.shares[f][m.latest] ?? 0)])),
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
