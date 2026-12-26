/** The view, kept in the address bar so any view can be shared. */
export const MODES = ["origins", "flows", "prices", "mix", "transition"] as const;
export type ModeName = (typeof MODES)[number];

export interface View {
  mode: ModeName;
  country: string;
  /** Empty means the newest day. */
  date: string;
  /** Quarter of an hour in Prices, or null for the day's average. */
  quarter: number | null;
  /** Year in Mix, Transition and the yearly trade. */
  year: number | null;
  /** What the yearly trade in Flows shows, or null for Europe's daily flows. */
  goods: "oil" | "lng" | "coal" | null;
  /** The credits, or a guided scene and its step. */
  page: "credits" | "scenes" | null;
  scene: string | null;
  step: number;
  /** longitude, latitude, zoom, bearing, pitch */
  camera: number[] | null;
}

const whole = (text: string | null) => (text !== null && /^\d+$/.test(text) ? Number(text) : null);

export function readView(): View {
  const q = new URLSearchParams(location.search);
  const camera = q.get("camera")?.split(",").map(Number);
  const page = q.get("page");
  return {
    mode: MODES.find((m) => m === q.get("mode")) ?? "origins",
    country: q.get("country") ?? "BE",
    date: /^\d{4}-\d\d-\d\d$/.test(q.get("date") ?? "") ? q.get("date")! : "",
    quarter: whole(q.get("quarter")),
    year: whole(q.get("year")),
    goods: (["oil", "lng", "coal"] as const).find((g) => g === q.get("goods")) ?? null,
    page: page === "credits" || page === "scenes" ? page : null,
    scene: q.get("scene"),
    step: whole(q.get("step")) ?? 0,
    camera: camera?.length === 5 && camera.every(Number.isFinite) ? camera : null,
  };
}

export function writeView(v: View): void {
  const q: string[] = [];
  const add = (key: string, value: string | number | null) => value !== null && value !== "" && q.push(`${key}=${encodeURIComponent(value)}`);
  if (v.page) add("page", v.page);
  if (v.scene) {
    add("scene", v.scene);
    add("step", v.step);
  } else {
    add("mode", v.mode);
    add("country", v.country);
    if (v.mode !== "mix" && v.mode !== "transition") add("date", v.date);
    if (v.mode === "prices") add("quarter", v.quarter);
    if (v.mode === "flows") add("goods", v.goods);
    if (v.mode === "transition" || v.mode === "mix" || v.mode === "flows") add("year", v.year);
  }
  if (v.camera) q.push(`camera=${v.camera.map((n) => +n.toFixed(2)).join(",")}`);
  // Browsers refuse the address bar more than a few changes a second, which playing would go past.
  clearTimeout(waiting);
  waiting = window.setTimeout(() => history.replaceState(null, "", `?${q.join("&")}`), 200);
}
let waiting = 0;
