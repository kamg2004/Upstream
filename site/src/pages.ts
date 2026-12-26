import type { Scene, SceneStep, Sources, Status } from "./data";
import { button, chart, el, longDate, sourced, sourceLine } from "./ui";

/** The credits: every source with its credit line. */
export function credits(sources: Sources | null, status: Status | null): Node[] {
  const checked = (key: string) => {
    const good = Object.values(status ?? {}).filter((s) => s.source === key && s.good).map((s) => s.good!).sort().at(-1);
    return good ? `Last fetched ${longDate(good)}.` : "";
  };
  return [
    el("h2", {}, "Sources and credits"),
    el("p", { class: "lead" }, "Upstream shows other people's data. Calculated numbers are Upstream's own, made from these sources."),
    ...(sources ? Object.entries(sources).map(([key, s]) =>
      el("section", { class: "credit" },
        el("h3", { class: "big" }, el("a", { href: s.link, target: "_blank", rel: "noopener" }, s.name)),
        el("p", {}, s.credit),
        el("p", { class: "note" }, `Licence: ${s.licence}. Updated: ${s.how_often}. ${checked(key)}`))) : [el("p", { class: "empty" }, "No data")]),
  ];
}

export function sceneList(scenes: Scene[], open: (id: string) => void): Node[] {
  return [
    el("h2", {}, "Guided scenes"),
    el("p", { class: "lead" }, "Three short stories. Every number links to its source."),
    ...scenes.map((s) => {
      const card = button("", () => open(s.id), { class: "card" });
      card.replaceChildren(el("strong", {}, s.title), el("span", {}, s.summary));
      return card;
    }),
    scenes.length ? "" : el("p", { class: "empty" }, "No data"),
  ].filter((x): x is HTMLElement => x !== "");
}

export function sceneStep(scene: Scene, at: number, go: (step: number) => void, leave: () => void): Node[] {
  const step: SceneStep = scene.steps[at];
  const text = el("p", { class: "story" });
  for (const part of step.text.split(/(\{\w+\})/)) {
    const n = step.numbers[part.slice(1, -1)];
    if (part.startsWith("{") && n) text.append(sourced(n.prov, n.text, n.unit, n.what));
    else text.append(part);
  }
  const provs = Object.values(step.numbers).map((n) => n.prov);
  const c = step.chart;
  return [
    el("p", { class: "source" }, `${scene.title}, ${at + 1} of ${scene.steps.length}`),
    el("h2", {}, step.title),
    text,
    el("div", { class: "steps" },
      at > 0 ? button("Back", () => go(at - 1), { class: "chip" }) : null,
      at < scene.steps.length - 1 ? button("Next", () => go(at + 1), { class: "chip main" }) : null,
      button(at < scene.steps.length - 1 ? "Leave the scene" : "Explore this view", leave, { class: "chip" })),
    sourceLine(...provs),
    c ? chart({
      title: c.title, unit: c.unit, steps: c.points.map(([d]) => (d.length === 7 ? d : longDate(d).replace(/^(\d+ \w{3})\w* (\d{4})$/, "$1"))), decimals: 0,
      series: [{ label: c.title, color: c.color, values: c.points.map(([, v]) => v) }],
      mark: c.mark ? { at: c.points.findIndex(([d]) => d === c.mark!.at), label: c.mark.label } : undefined, source: c.prov,
    }) : null,
  ].filter((x): x is HTMLElement => x !== null);
}
