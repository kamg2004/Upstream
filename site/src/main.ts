import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "./style.css";
import { loadDay, loadIndex } from "./data";
import { Globe } from "./map";
import { drawPanel, longDate } from "./panel";
import { readView, writeView, type View } from "./state";

const NAMES: Record<string, string> = { BE: "Belgium", NL: "Netherlands", DE: "Germany", FR: "France", UK: "United Kingdom", LU: "Luxembourg" };

const byId = (id: string) => document.getElementById(id)!;
const index = (await loadIndex()) ?? { days: [], countries: [] };
const asked = readView();
const view: View = {
  mode: "origins",
  country: asked.country && asked.country in NAMES ? asked.country : "BE",
  date: asked.date && index.days.includes(asked.date) ? asked.date : (index.days.at(-1) ?? ""),
  camera: asked.camera ?? null,
};

function choices(parent: HTMLElement, options: [string, string][], pick: (value: string) => void): void {
  parent.replaceChildren(
    ...options.map(([value, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.value = value;
      button.textContent = label;
      button.addEventListener("click", () => pick(value));
      return button;
    }),
  );
}

function press(parent: HTMLElement, value: string): void {
  for (const b of parent.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.value === value));
}

let turn = 0;
async function draw(): Promise<void> {
  const mine = ++turn;
  writeView(view);
  press(byId("dates"), view.date);
  press(byId("countries"), view.country);
  const day = view.date ? await loadDay(view.date) : null;
  if (mine !== turn) return; // a newer choice was made while this one loaded
  drawPanel(byId("panel"), day, view.country, NAMES[view.country]);
  await globe?.show(view.country, day?.zones[day.aliases[view.country] ?? view.country] ?? null);
}

function pickCountry(country: string): void {
  view.country = country;
  void draw();
}

let globe: Globe | null = null;
try {
  globe = new Globe(byId("map"), view.camera, pickCountry, (camera) => {
    view.camera = camera;
    writeView(view);
  });
} catch {
  byId("map").textContent = "The globe needs WebGL 2, which this browser doesn't offer. The numbers still work.";
}

choices(byId("dates"), index.days.map((d) => [d, longDate(d)]), (date) => {
  view.date = date;
  void draw();
});
choices(byId("countries"), Object.entries(NAMES), pickCountry);
void draw();
