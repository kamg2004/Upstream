/** The view, kept in the address bar so any view can be shared. */
export interface View {
  mode: "origins";
  country: string;
  date: string;
  /** longitude, latitude, zoom, bearing, pitch */
  camera: number[] | null;
}

export function readView(): Partial<View> {
  const q = new URLSearchParams(location.search);
  const camera = q.get("camera")?.split(",").map(Number);
  return {
    country: q.get("country") ?? undefined,
    date: q.get("date") ?? undefined,
    camera: camera?.length === 5 && camera.every(Number.isFinite) ? camera : null,
  };
}

export function writeView(view: View): void {
  const q = [`mode=${view.mode}`, `country=${encodeURIComponent(view.country)}`, `date=${encodeURIComponent(view.date)}`];
  if (view.camera) q.push(`camera=${view.camera.map((n) => +n.toFixed(2)).join(",")}`);
  history.replaceState(null, "", `?${q.join("&")}`);
}
