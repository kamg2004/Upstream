import type { Provenance, Sources, Status } from "./data";

/** Building blocks for the panel: elements, numbers with a source, tables and charts. */
type Child = Node | string | null | false | undefined;

export function el(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));
  return node;
}

export function button(label: string, act: () => void, attrs: Record<string, string> = {}): HTMLElement {
  const b = el("button", { type: "button", ...attrs }, label);
  b.addEventListener("click", act);
  return b;
}

const digits = (n: number) => new Intl.NumberFormat("en-GB", { minimumFractionDigits: n, maximumFractionDigits: n });
const formats = [digits(0), digits(1), digits(2)];
export const num = (value: number, decimals: 0 | 1 | 2 = 1) => formats[decimals].format(value).replace(/^-(0(\.0+)?)$/, "$1").replace("-", "−");
export const pct = (share: number) => num(share * 100);

/** "24 December 2026", "November 2026" or "2025", depending on how exact the date is. */
export function longDate(iso: string): string {
  if (iso.length === 4) return iso;
  const month = iso.length === 7;
  const style: Intl.DateTimeFormatOptions = { ...(month ? {} : { day: "numeric" }), month: "long", year: "numeric", timeZone: "UTC" };
  return new Intl.DateTimeFormat("en-GB", style).format(new Date(month ? `${iso}-01T00:00:00Z` : `${iso.slice(0, 10)}T00:00:00Z`));
}
export const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** A number that opens its source card when pressed. */
export function sourced(p: Provenance, text: string, unit: string, what: string): HTMLElement {
  const full = unit.startsWith("€") ? `€${text}${unit.slice(1)}` : `${text} ${unit}`.trim();
  const b = el("button", { type: "button", class: "num", "aria-label": `${what}: ${full}. Show source` }, text);
  b.addEventListener("click", () => showSource(p, full, what, b));
  return b;
}

function showSource(p: Provenance, value: string, what: string, near: HTMLElement): void {
  const card = document.getElementById("source-card")!;
  card.replaceChildren(
    el("strong", {}, value),
    el("p", {}, what),
    el("dl", {},
      el("dt", {}, "Kind"), el("dd", {}, p.kind),
      el("dt", {}, "Source"), el("dd", {}, el("a", { href: p.url, target: "_blank", rel: "noopener" }, p.source)),
      el("dt", {}, "Date"), el("dd", {}, longDate(p.date))),
    p.note ? el("p", { class: "note" }, p.note) : "",
  );
  card.showPopover();
  const at = near.getBoundingClientRect();
  const { width, height } = card.getBoundingClientRect();
  card.style.left = `${Math.max(8, Math.min(at.right - width, innerWidth - width - 8))}px`;
  card.style.top = `${at.bottom + height + 8 > innerHeight ? Math.max(8, at.top - height - 6) : at.bottom + 6}px`;
}

/** The line under every panel and chart that says where its numbers come from. */
export function sourceLine(...from: (Provenance | null | undefined)[]): HTMLElement {
  const line = el("p", { class: "source" }, "Source: ");
  const seen = new Set<string>();
  for (const p of from) {
    if (!p || seen.has(p.source + p.date)) continue;
    if (seen.size) line.append("; ");
    seen.add(p.source + p.date);
    line.append(el("a", { href: p.url, target: "_blank", rel: "noopener" }, p.source), `, ${longDate(p.date)}`);
  }
  line.append(".");
  return line;
}

const WEEKLY = ["world-mix"]; // fetched once a week, because the figures are yearly
/** Says so when a source stopped answering, or when nothing was fetched for days. */
export function ageNotes(status: Status | null, sources: Sources | null, jobs: string[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const job of jobs) {
    const s = status?.[job];
    if (!s) continue;
    const name = sources?.[s.source]?.name ?? s.source;
    const hours = s.good ? (Date.now() - Date.parse(s.good)) / 3.6e6 : null;
    if (s.off) out.push(el("p", { class: "note" }, `This source is switched off for now: ${s.source}.`));
    else if (!s.ok || hours === null || hours > (WEEKLY.includes(job) ? 24 * 9 : 36))
      out.push(el("p", { class: "warn" }, hours === null ? `${name} hasn't answered yet.` : `${name} couldn't be refreshed. These figures were fetched ${age(hours)} ago.`));
  }
  return out;
}
const age = (hours: number) => (hours < 1.5 ? "an hour" : hours < 48 ? `${Math.round(hours)} hours` : `${Math.round(hours / 24)} days`);

export type Cell = string | HTMLElement;
/** The plain table that every mode has. The first `text` columns are words, the rest numbers. */
export function table(heads: string[], rows: Cell[][], text = 1, summary = "Show as a table"): HTMLElement {
  const cell = (tag: string, c: Cell, i: number, attrs = {}) => el(tag, { ...attrs, ...(i >= text ? { class: "right" } : {}) }, c);
  return el("details", { "data-keep": summary }, el("summary", {}, summary),
    el("div", { class: "scroll", tabindex: "0" }, el("table", {},
      el("thead", {}, el("tr", {}, ...heads.map((h, i) => cell("th", h, i, { scope: "col" })))),
      el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((c, i) => (i === 0 ? cell("th", c, i, { scope: "row" }) : cell("td", c, i)))))))));
}

export interface Bar { label: string; color?: string; size: number; value: HTMLElement; detail?: Child }
/** Rows of a name, a number and a bar. */
export function bars(rows: Bar[]): HTMLElement {
  if (!rows.length) return el("p", { class: "none" }, "no data");
  const largest = Math.max(...rows.map((r) => r.size), 1e-9);
  return el("ul", {}, ...rows.map((r) => {
    const bar = el("span", { class: "bar" });
    bar.style.width = `${Math.max((100 * r.size) / largest, 0)}%`;
    if (r.color) bar.style.background = r.color;
    return el("li", {}, el("span", { class: "label" }, r.label), r.value, bar, r.detail ? el("small", {}, r.detail) : null);
  }));
}

export function column(title: string, unit: string, rows: Bar[]): HTMLElement {
  return el("div", { class: "column" }, el("h3", {}, title, el("span", {}, unit)), bars(rows));
}

/** One bar cut into parts. Decorative twin of a list that carries the numbers. */
export function stack(parts: { color: string; share: number }[]): HTMLElement {
  const out = el("div", { class: "stack", "aria-hidden": "true" });
  for (const p of parts) {
    const i = el("i");
    i.style.background = p.color;
    i.style.flexGrow = String(p.share);
    out.append(i);
  }
  return out;
}

export function slider(label: string, min: number, max: number, value: number, change: (v: number) => void, say: (v: number) => string): HTMLInputElement {
  const input = el("input", { type: "range", min: String(min), max: String(max), step: "1", "aria-label": label, "aria-valuetext": say(value) }) as HTMLInputElement;
  input.value = String(value);
  input.addEventListener("input", () => {
    input.setAttribute("aria-valuetext", say(+input.value));
    change(+input.value);
  });
  return input;
}

const SVG = "http://www.w3.org/2000/svg";
export function svg(tag: string, attrs: Record<string, string | number>, ...children: (Node | string)[]): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

export interface ChartSeries { label: string; color: string; values: (number | null)[] }
export interface ChartOptions {
  title: string;
  unit: string;
  /** What stands on the horizontal axis, one for every value. */
  steps: string[];
  series: ChartSeries[];
  stacked?: boolean;
  /** A line at one step, such as the chosen year. */
  mark?: { at: number; label?: string };
  decimals?: 0 | 1 | 2;
  source: Provenance;
}

/** Lines, or areas on top of each other, with a readout that follows the pointer. */
export function chart(o: ChartOptions): HTMLElement {
  const width = Math.max(280, Math.min(544, (document.getElementById("panel")?.clientWidth ?? 600) - 56));
    const n = o.steps.length;
  const sums = o.steps.map((_, i) => o.series.reduce((s, r) => s + Math.max(r.values[i] ?? 0, 0), 0));
  const all = o.stacked ? sums : o.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const ticks = niceTicks(Math.min(0, ...all), Math.max(...all, 1e-9));
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const [height, left, right, top, bottom] = [190, high >= 10_000 ? 52 : 40, 8, 12, 22];
  const x = (i: number) => left + ((width - left - right) * i) / Math.max(n - 1, 1);
  const y = (v: number) => top + (height - top - bottom) * (1 - (v - low) / (high - low));
  const image = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${o.title}, ${o.unit}, ${o.steps[0]} to ${o.steps[n - 1]}. The table below holds the numbers.` });

  for (const t of ticks) image.append(svg("line", { x1: left, x2: width - right, y1: y(t), y2: y(t), class: t === 0 ? "axis" : "grid" }), svg("text", { x: left - 6, y: y(t) + 4, "text-anchor": "end" }, num(t, high - low < 3 ? 1 : 0)));
  const every = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(width / 95))));
  for (let i = 0; i < n; i += every) image.append(svg("text", { x: x(i), y: height - 5, "text-anchor": i === 0 ? "start" : "middle" }, o.steps[i]));

  const base = o.steps.map(() => 0);
  for (const s of o.series) {
    if (o.stacked) {
      if (!s.values.some((v) => v && v > 0)) continue;
      const up = o.steps.map((_, i) => `${x(i)},${y(base[i] + Math.max(s.values[i] ?? 0, 0))}`);
      const down = o.steps.map((_, i) => `${x(i)},${y(base[i])}`).reverse();
      image.append(svg("polygon", { points: [...up, ...down].join(" "), fill: s.color, class: "area" }));
      s.values.forEach((v, i) => (base[i] += Math.max(v ?? 0, 0)));
    } else {
      let d = "";
      s.values.forEach((v, i) => { if (v !== null) d += `${d && s.values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
      image.append(svg("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round" }));
    }
  }
  if (o.mark) {
    const at = x(o.mark.at);
    image.append(svg("line", { x1: at, x2: at, y1: top, y2: height - bottom, class: "mark" }));
    if (o.mark.label) image.append(svg("text", { x: at + (at > width / 2 ? -6 : 6), y: top + 10, "text-anchor": at > width / 2 ? "end" : "start", class: "said" }, o.mark.label));
  }
  const cross = svg("line", { y1: top, y2: height - bottom, class: "cross", visibility: "hidden" });
  image.append(cross);
  const tip = el("div", { class: "tip", hidden: "" });
  const box = el("div", { class: "plot" }, image as unknown as HTMLElement, tip);
  const point = (e: PointerEvent) => {
    const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - box.getBoundingClientRect().left - left) / (width - left - right)) * (n - 1))));
    cross.setAttribute("x1", String(x(i)));
    cross.setAttribute("x2", String(x(i)));
    cross.setAttribute("visibility", "visible");
    const rows = o.series.filter((s) => (o.stacked ? (s.values[i] ?? 0) > 0 : true));
    tip.replaceChildren(el("strong", {}, o.steps[i]), ...(o.stacked ? rows.reverse() : rows).map((s) => {
      const key = el("i", { class: "swatch" });
      key.style.background = s.color;
      const v = s.values[i];
      return el("span", {}, key, `${s.label} `, el("b", {}, v === null ? "no data" : `${num(v, o.decimals ?? 1)} ${o.unit}`));
    }));
    tip.hidden = false;
    tip.style.left = `${Math.max(0, x(i) > width / 2 ? x(i) - tip.offsetWidth - 10 : x(i) + 10)}px`;
  };
  box.addEventListener("pointermove", point);
  box.addEventListener("pointerdown", point);
  box.addEventListener("pointerleave", () => {
    tip.hidden = true;
    cross.setAttribute("visibility", "hidden");
  });
  const legend = o.series.length > 1 ? el("p", { class: "legend" }, ...o.series.filter((s) => s.values.some((v) => v)).map((s) => {
    const key = el("i", { class: "swatch" });
    key.style.background = s.color;
    return el("span", {}, key, s.label);
  })) : null;
  return el("figure", {}, el("figcaption", {}, o.title, el("span", {}, o.unit)), legend, box, sourceLine(o.source));
}

function niceTicks(low: number, high: number): number[] {
  const raw = (high - low) / 4;
  const size = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * size).find((s) => s >= raw)!;
  const out = [];
  for (let k = Math.floor(low / step); ; k++) {
    out.push(k * step);
    if (k * step >= high - 1e-9) return out;
  }
}
