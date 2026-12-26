import type { Day, Row, Zone } from "./data";
import { GROUPS } from "./origins";

const one = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (share: number) => one.format(share * 100);
export const longDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

type Child = Node | string;
function el(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/** A number that opens its source card when pressed. */
function number(day: Day, text: string, unit: string, what: string, prov: string): HTMLElement {
  const button = el("button", { type: "button", class: "num", "aria-label": `${what}: ${text} ${unit}. Show source` }, text);
  button.addEventListener("click", () => showSource(day, `${text} ${unit}`, what, prov, button));
  return button;
}

function showSource(day: Day, value: string, what: string, prov: string, near: HTMLElement): void {
  const p = day.provenance[prov];
  const card = document.getElementById("source-card")!;
  const link = el("a", { href: p.url, target: "_blank", rel: "noopener" }, p.source);
  card.replaceChildren(
    el("strong", {}, value),
    el("p", {}, what),
    el("dl", {}, el("dt", {}, "Kind"), el("dd", {}, p.kind), el("dt", {}, "Source"), el("dd", {}, link), el("dt", {}, "Date"), el("dd", {}, longDate(p.date))),
    ...(p.note ? [el("p", { class: "note" }, p.note)] : []),
  );
  card.showPopover();
  const at = near.getBoundingClientRect();
  const { width, height } = card.getBoundingClientRect();
  card.style.left = `${Math.max(8, Math.min(at.right - width, innerWidth - width - 8))}px`;
  card.style.top = `${at.bottom + height + 8 > innerHeight ? Math.max(8, at.top - height - 6) : at.bottom + 6}px`;
}

function swatch(row: Row): HTMLElement {
  const key = el("i", { class: `swatch ${row.group ?? "none"}` });
  if (row.group) key.style.background = GROUPS[row.group].color;
  return key;
}

function column(day: Day, title: string, unit: string, rows: Row[], show: (r: Row) => string): HTMLElement {
  const list = el("ul");
  const largest = Math.max(...rows.map((r) => r.gwh));
  for (const r of rows) {
    const bar = el("span", { class: "bar" });
    bar.style.width = `${(100 * r.gwh) / largest}%`;
    if (r.group) bar.style.background = GROUPS[r.group].color;
    list.append(
      el("li", {},
        el("span", { class: "label" }, r.label),
        number(day, show(r), unit === "%" ? "% of inflow" : "GWh", `${title}: ${r.label}`, r.prov),
        bar,
        ...(r.detail ? [el("small", {}, r.detail)] : [])),
    );
  }
  return el("div", { class: "column" }, el("h3", {}, title, el("span", {}, unit)), rows.length ? list : el("p", { class: "none" }, "no data"));
}

function table(day: Day, zone: Zone): HTMLElement {
  const body = el("tbody");
  const parts: [string, Row[]][] = [["Traced back to", zone.origins], ["Entered through", zone.entries], ["Went to", zone.exits]];
  for (const [part, rows] of parts)
    for (const r of rows)
      body.append(el("tr", {}, el("td", {}, part), el("th", { scope: "row" }, r.label), el("td", {}, one.format(r.gwh)), el("td", {}, pct(r.share)), el("td", {}, day.provenance[r.prov].kind)));
  const head = el("tr", {}, ...["Part", "Name", "GWh", "% of inflow", "Kind"].map((h) => el("th", { scope: "col" }, h)));
  return el("details", {}, el("summary", {}, "Show as a table"), el("div", { class: "scroll" }, el("table", {}, el("thead", {}, head), body)));
}

export function drawPanel(panel: HTMLElement, day: Day | null, country: string, countryName: string): void {
  const open = panel.querySelector("details")?.open ?? false;
  const code = day?.aliases[country] ?? country;
  const zone = day?.zones[code];
  if (!day || !zone) {
    panel.replaceChildren(el("h2", {}, countryName || "Gas origins"), el("p", { class: "empty" }, "No data"));
    return;
  }
  const stack = el("div", { class: "stack", "aria-hidden": "true" });
  for (const r of zone.origins) {
    const part = swatch(r);
    part.style.flexGrow = String(r.share);
    stack.append(part);
  }
  const details = table(day, zone);
  details.toggleAttribute("open", open);
  panel.replaceChildren(
    el("h2", {}, countryName),
    el("p", { class: "lead" }, number(day, one.format(zone.inflow.gwh), "GWh", "Gas that came in", zone.inflow.prov), ` GWh of gas came in on ${longDate(day.date)}`),
    ...(code !== country ? [el("p", { class: "note" }, `${countryName} shares ${zone.name}'s gas zone, so these are the figures for that zone.`)] : []),
    ...zone.notes.map((n) => el("p", { class: "note" }, n)),
    stack,
    el("div", { class: "columns" },
      column(day, "Traced back to", "%", zone.origins, (r) => pct(r.share)),
      column(day, "Entered through", "GWh", zone.entries, (r) => one.format(r.gwh)),
      column(day, "Went to", "GWh", zone.exits, (r) => one.format(r.gwh))),
    details,
    el("p", { class: "foot" }, `ENTSOG readings, retrieved ${longDate(day.retrieved)}. Press a number for its source. The globe leaves out paths that carry less than 0.5% of the gas.`),
  );
}
