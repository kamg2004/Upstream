import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "./style.css";
import { load, loadWorld, type Index, type Scene, type Sources, type Status } from "./data";
import { Globe } from "./map";
import { flows } from "./modes/flows";
import { mix } from "./modes/mix";
import { byName, toCountry, toZone, type Context, type Mode } from "./modes/mode";
import { origins } from "./modes/origins";
import { prices } from "./modes/prices";
import { transition } from "./modes/transition";
import { onStill, pauseMotion, still, systemStill } from "./motion";
import { play, playButton, stopPlaying } from "./player";
import { credits, sceneList, sceneStep } from "./pages";
import { MODES, readView, writeView, type ModeName, type View } from "./state";
import { button, el } from "./ui";

const LABELS: Record<ModeName, string> = { origins: "Origins", flows: "Flows", prices: "Prices", mix: "Mix", transition: "Transition" };
const DRAW: Record<ModeName, Mode> = { origins, flows, prices, mix, transition };
const SUBJECT: Record<ModeName, string> = {
  origins: "Where Europe's gas was really produced",
  flows: "Gas, electricity, oil, coal and ships on the move",
  prices: "What power costs for the day ahead",
  mix: "What every country runs on",
  transition: "Power plants opening and closing worldwide since 1950",
};

const byId = (id: string) => document.getElementById(id)!;
const [index, status, sources, scenes, world] = await Promise.all([
  load<Index>("index.json"), load<Status>("status.json"), load<Sources>("sources.json"), load<{ scenes: Scene[] }>("scenes.json"), loadWorld(),
]);
const days = index ?? { updated: "", gas: [], prices: [], power: [], tanks: [] };
const view: View = readView();

/** The days a mode has data for. Mix and Transition go by year. */
const daysOf = (mode: ModeName) => (mode === "prices" ? days.prices : mode === "origins" || mode === "flows" ? days.gas : []);
/** The wanted day, or the newest one when the mode doesn't reach that far. */
function dayFor(mode: ModeName, wanted: string): string {
  const all = daysOf(mode);
  const last = all.at(-1) ?? "";
  return !wanted || wanted > last ? last : wanted;
}

const tabs = byId("modes");
tabs.replaceChildren(...MODES.map((m, i) => button(LABELS[m], () => setMode(m), { "data-mode": m, "aria-keyshortcuts": String(i + 1), title: `Key ${i + 1}` })));
const country = byId("country") as HTMLSelectElement;
const date = byId("date") as HTMLInputElement;

function setMode(mode: ModeName): void {
  stopPlaying();
  // These two have no totals for the world or its parts.
  if ((mode === "origins" || mode === "prices") && view.country in world.regions) view.country = "BE";
  change({ mode, year: mode === view.mode ? view.year : null, page: null, scene: null, step: 0, camera: null });
}

function change(part: Partial<View>): void {
  if (part.mode) lastPlaces = "";
  Object.assign(view, part);
  void draw();
}

let turn = 0;
let lastPlaces = "";
let shown = "";
async function draw(): Promise<void> {
  const mine = ++turn;
  const scene = scenes?.scenes.find((s) => s.id === view.scene);
  view.step = scene ? Math.min(view.step, scene.steps.length - 1) : 0;
  const step = scene?.steps[view.step];
  if (step) Object.assign(view, { mode: step.view.mode, country: step.view.country ?? view.country, date: step.view.date ?? "", quarter: null, goods: null, year: null });
  writeView(view);

  const context: Context = { view, date: dayFor(view.mode, view.date), index: days, status, sources, change };
  const drawn = await DRAW[view.mode](context);
  if (mine !== turn) return; // a newer choice was made while this one loaded

  const leave = () => change({ scene: null, page: null, step: 0 });
  const panel = view.page === "credits" ? credits(sources, status)
    : step ? sceneStep(scene!, view.step, (s) => change({ step: s }), leave)
    : view.page === "scenes" ? sceneList(scenes?.scenes ?? [], (id) => change({ scene: id, step: 0, page: null }))
    : drawn.panel;
  const what = `${view.page}/${view.scene}/${view.step}/${view.mode}/${view.country}`;
  setPanel(panel, what !== shown);
  shown = what;
  header(drawn.places, context.date, !!step || !!view.page, drawn.yearly ?? false);
  await globe?.show(drawn.picture, step?.view.camera);
}

/** New contents, with the reader's place kept: open tables, scroll and keyboard focus. */
function setPanel(nodes: Node[], fresh: boolean): void {
  const panel = byId("panel");
  const open = new Set([...panel.querySelectorAll<HTMLDetailsElement>("details[open]")].map((d) => d.dataset.keep));
  const scroll = fresh ? 0 : panel.scrollTop;
  const active = document.activeElement;
  // A slider that is being dragged has to survive, so it moves into the new panel.
  const held = active instanceof HTMLInputElement && active.type === "range" && panel.contains(active) ? active : null;
  const pressed = active instanceof HTMLButtonElement && panel.contains(active) ? active.dataset.keep ?? active.textContent : null;
  const box = document.createElement("div");
  box.append(...nodes);
  for (const d of box.querySelectorAll<HTMLDetailsElement>("details")) d.open = open.has(d.dataset.keep);
  if (held && !fresh) {
    const twin = box.querySelector<HTMLInputElement>(`input[type=range][aria-label="${held.getAttribute("aria-label")}"]`);
    const old = panel.querySelector(".timeline");
    if (twin && old) {
      // Everything around the slider is renewed; the timeline itself stays in the page.
      const next = twin.closest(".timeline")!;
      old.querySelector("output")!.textContent = next.querySelector("output")!.textContent;
      const chips = [...next.querySelectorAll("button")];
      old.querySelectorAll("button").forEach((b, i) => b.replaceWith(chips[i]));
      while (old.previousSibling) old.previousSibling.remove();
      while (old.nextSibling) old.nextSibling.remove();
      const all = [...box.childNodes];
      const middle = all.indexOf(next as ChildNode);
      old.before(...all.slice(0, middle));
      old.after(...all.slice(middle + 1));
      return;
    }
  }
  panel.replaceChildren(...box.childNodes);
  panel.scrollTop = scroll;
  if (pressed) {
    const again = [...panel.querySelectorAll("button")].find((b) => (b.dataset.keep ?? b.textContent) === pressed) ?? (fresh ? panel : null);
    (again as HTMLElement | null)?.focus({ preventScroll: true });
  }
}

function header(places: [string, string][], day: string, hide: boolean, yearly: boolean): void {
  for (const b of tabs.querySelectorAll("button")) b.setAttribute("aria-pressed", String(!hide && b.dataset.mode === view.mode));
  byId("scenes").setAttribute("aria-pressed", String(view.page === "scenes" || !!view.scene));
  byId("credits").setAttribute("aria-pressed", String(view.page === "credits"));
  byId("subject").textContent = SUBJECT[view.mode];
  byId("controls").hidden = hide;
  document.title = `${LABELS[view.mode]} – Upstream`;

  const code = view.mode === "prices" ? toZone(view.country) : toCountry(view.country);
  const named = world.countries[code]?.name ?? "Choose a country";
  const options = places.some(([c]) => c === code) ? places : [...places, [code, named] as [string, string]].sort(byName);
  const now = options.map(([c, n]) => c + n).join();
  if (now !== lastPlaces) {
    const option = ([c, n]: [string, string]) => el("option", { value: c }, n);
    const regions = options.filter(([c]) => c in world.regions);
    const rest = options.filter(([c]) => !(c in world.regions));
    country.replaceChildren(...(regions.length ? [el("optgroup", { label: "Parts of the world" }, ...regions.map(option)), el("optgroup", { label: "Countries" }, ...rest.map(option))] : options.map(option)));
  }
  lastPlaces = now;
  country.value = code;

  const all = daysOf(view.mode);
  byId("day").hidden = !all.length || yearly;
  date.min = all[0] ?? "";
  date.max = all.at(-1) ?? "";
  if (date.value !== day) date.value = day;
  const twin = daysButton();
  if (twin.textContent !== byId("play").textContent) {
    const focused = document.activeElement === byId("play");
    byId("play").replaceWith(twin);
    if (focused) twin.focus();
  }
  (byId("before") as HTMLButtonElement).disabled = !all.some((d) => d < day);
  (byId("after") as HTMLButtonElement).disabled = !all.some((d) => d > day);
}

function step(by: 1 | -1): void {
  const all = daysOf(view.mode);
  const now = dayFor(view.mode, view.date);
  const next = by > 0 ? all.find((d) => d > now) : all.findLast((d) => d < now);
  if (next) change({ date: next });
}

/** Plays the days one after the other, from the chosen one or from the first. */
function daysButton(): HTMLButtonElement {
  const start = () => {
    const all = daysOf(view.mode);
    let i = all.indexOf(dayFor(view.mode, view.date));
    if (i >= all.length - 1) i = -1;
    play(() => {
      change({ date: all[++i] });
      return i < all.length - 1;
    }, 1600);
  };
  return playButton(start, () => change({}), { id: "play", title: "Play the days" });
}

country.addEventListener("change", () => change({ country: country.value }));
date.addEventListener("change", () => { stopPlaying(); if (date.value) change({ date: date.value }); });
byId("before").addEventListener("click", () => { stopPlaying(); step(-1); });
byId("after").addEventListener("click", () => { stopPlaying(); step(1); });
byId("scenes").addEventListener("click", () => { stopPlaying(); change({ page: "scenes", scene: null }); });
byId("credits").addEventListener("click", () => { stopPlaying(); change({ page: "credits", scene: null }); });
const motion = byId("motion");
const sayMotion = () => {
  motion.hidden = systemStill(); // the system's own setting wins
  motion.textContent = still() ? "Resume motion" : "Pause motion";
};
motion.addEventListener("click", () => pauseMotion(!still()));
onStill(sayMotion);
sayMotion();
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches?.("input:not([type=range]), select")) return;
  const mode = MODES[Number(e.key) - 1];
  if (mode) setMode(mode);
});

let globe: Globe | null = null;
try {
  globe = new Globe(byId("map"), view.camera, (code) => !view.scene && !view.page && change({ country: code }), (camera) => {
    view.camera = camera;
    writeView(view);
  });
} catch {
  byId("map").textContent = "The globe needs WebGL 2, which this browser doesn't offer. The numbers still work.";
}
void draw();
