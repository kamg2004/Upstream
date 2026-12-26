import { MapLibreOverlay } from "@deck.gl/maplibre";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { TripsLayer } from "@deck.gl/geo-layers";
import { Map as GlobeMap, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import atlasUrl from "world-atlas/countries-50m.json?url";
import type { Position } from "geojson";
import type { TrailEnd, Zone } from "./data";
import { GROUPS, rgb, type Group } from "./origins";

setWorkerUrl(workerUrl);

/** ISO 3166 numeric codes, as world-atlas uses them, for the countries that can be opened. */
const NUMERIC: Record<string, string> = { "056": "BE", "528": "NL", "276": "DE", "250": "FR", "826": "UK", "442": "LU" };

const LAP = 6; // seconds for a pulse to run along a leg
const TAIL = 0.35;
const LIFT = 4000; // metres; keeps the dots above the lines that end in them

interface Strand { path: [number, number][]; times: number[]; color: [number, number, number]; width: number }

/** One strand per origin on every leg, side by side, each as wide as its volume. */
function strands(zone: Zone, degreesPerPixel: number): Strand[] {
  const out: Strand[] = [];
  const perGwh = 14 / Math.max(zone.inflow.gwh, 1);
  for (const leg of zone.trail.legs) {
    const parts = Object.entries(leg.by) as [Group, number][];
    const width = (gwh: number) => Math.max(gwh * perGwh, 0.75);
    const total = parts.reduce((sum, [, gwh]) => sum + width(gwh), 0);
    let edge = -total / 2;
    for (const [group, gwh] of parts) {
      const w = width(gwh);
      const path = shift(curve(leg.path), (edge + w / 2) * degreesPerPixel);
      out.push({ path, times: path.map((_, i) => i / (path.length - 1)), color: rgb(GROUPS[group].color), width: w });
      edge += w;
    }
  }
  return out;
}

/**
 * world-atlas joins shapes across the 180th meridian, so Russia's outline jumps
 * from +180 to -180 and would be filled right across the map. This lets the
 * longitude run on past 180 instead. A ring around the pole gets closed there.
 */
function unwrap(ring: Position[]): Position[] {
  let turn = 0;
  const out = ring.map(([lon, lat], i) => {
    if (i > 0) turn -= 360 * Math.round((lon - ring[i - 1][0]) / 360);
    return [lon + turn, lat];
  });
  if (turn !== 0) out.push([out[out.length - 1][0], -90], [out[0][0], -90], out[0]);
  return out;
}

/** A smooth line through all points (Catmull-Rom). */
function curve(points: [number, number][]): [number, number][] {
  if (points.length < 2) return points;
  const p = [points[0], ...points, points[points.length - 1]];
  const out: [number, number][] = [];
  for (let i = 1; i < p.length - 2; i++)
    for (let s = 0; s < 16; s++) {
      const t = s / 16;
      const at = (k: 0 | 1) =>
        0.5 * (2 * p[i][k] + (p[i + 1][k] - p[i - 1][k]) * t + (2 * p[i - 1][k] - 5 * p[i][k] + 4 * p[i + 1][k] - p[i + 2][k]) * t * t + (3 * p[i][k] - p[i - 1][k] - 3 * p[i + 1][k] + p[i + 2][k]) * t ** 3);
      out.push([at(0), at(1)]);
    }
  out.push(points[points.length - 1]);
  return out;
}

/** Moves a line sideways by `by` degrees of latitude. */
function shift(path: [number, number][], by: number): [number, number][] {
  return path.map(([lon, lat], i) => {
    const a = path[Math.max(i - 1, 0)];
    const b = path[Math.min(i + 1, path.length - 1)];
    const squeeze = Math.cos((lat * Math.PI) / 180);
    const dx = (b[0] - a[0]) * squeeze;
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy) || 1;
    return [lon + ((dy / length) * by) / squeeze, lat - (dx / length) * by];
  });
}

/** Ends to name: where several of a kind sit close together, only the largest. */
function named(ends: TrailEnd[]): TrailEnd[] {
  const out: TrailEnd[] = [];
  for (const e of [...ends].sort((a, b) => b.gwh - a.gwh))
    if (!out.some((o) => o.label === e.label && Math.hypot((o.at[0] - e.at[0]) * 0.6, o.at[1] - e.at[1]) < 2.2)) out.push(e);
  return out;
}

export class Globe {
  private map: GlobeMap;
  private overlay = new MapLibreOverlay({ interleaved: true, layers: [] });
  private zone: Zone | null = null;
  private lines: Strand[] = [];
  private names: TrailEnd[] = [];
  private framed: boolean;
  private frame = 0;
  private still = matchMedia("(prefers-reduced-motion: reduce)");
  readonly ready: Promise<void>;

  constructor(container: HTMLElement, camera: number[] | null, onPick: (code: string) => void, onMove: (camera: number[]) => void) {
    const [lon, lat, zoom, bearing, pitch] = camera ?? [6, 52, innerWidth < 760 ? 2.6 : 3.7, 0, 0];
    this.framed = camera !== null; // a shared view keeps its own camera
    this.map = new GlobeMap({
      container,
      canvasContextAttributes: { antialias: true },
      center: [lon, lat],
      zoom,
      bearing,
      pitch,
      minZoom: 1,
      maxZoom: 8,
      attributionControl: false,
      style: {
        version: 8,
        projection: { type: "globe" },
        sources: {},
        layers: [{ id: "sea", type: "background", paint: { "background-color": "#14171a" } }],
      },
    });
    this.ready = this.start(onPick, onMove);
    this.still.addEventListener("change", () => this.animate());
  }

  private async start(onPick: (code: string) => void, onMove: (camera: number[]) => void): Promise<void> {
    const [atlas] = await Promise.all([
      fetch(atlasUrl).then((r) => r.json() as Promise<Topology<{ countries: GeometryCollection }>>),
      this.map.once("load"),
    ]);
    const shapes = feature(atlas, atlas.objects.countries);
    for (const f of shapes.features) {
      f.properties = { code: NUMERIC[String(f.id)] ?? "" };
      if (f.geometry.type === "Polygon") f.geometry.coordinates = f.geometry.coordinates.map(unwrap);
      if (f.geometry.type === "MultiPolygon") f.geometry.coordinates = f.geometry.coordinates.map((p) => p.map(unwrap));
    }
    this.map.addSource("countries", { type: "geojson", data: shapes });
    this.map.addLayer({ id: "land", type: "fill", source: "countries", paint: { "fill-color": "#24272a", "fill-antialias": false } });
    this.map.addLayer({ id: "chosen", type: "fill", source: "countries", filter: ["==", ["get", "code"], "-"], paint: { "fill-color": "#3a3f44" } });
    this.map.addLayer({ id: "borders", type: "line", source: "countries", paint: { "line-color": "#14171a", "line-width": 1 } });
    this.map.addControl(this.overlay);

    this.map.on("click", "land", (e) => {
      const code = e.features?.[0]?.properties.code;
      if (code) onPick(code);
    });
    this.map.on("mousemove", "land", (e) => {
      this.map.getCanvas().style.cursor = e.features?.[0]?.properties.code ? "pointer" : "";
    });
    this.map.on("mouseleave", "land", () => (this.map.getCanvas().style.cursor = ""));
    this.map.on("zoomend", () => {
      this.layTrail();
      this.animate();
    });
    this.map.on("moveend", () => {
      const c = this.map.getCenter();
      onMove([c.lng, c.lat, this.map.getZoom(), this.map.getBearing(), this.map.getPitch()]);
    });
  }

  async show(country: string, zone: Zone | null): Promise<void> {
    await this.ready;
    this.map.setFilter("chosen", ["==", ["get", "code"], country]);
    this.zone = zone;
    this.names = named(zone?.trail.ends ?? []);
    this.layTrail();
    this.animate();
    if (zone && !this.framed) this.turnTo(zone);
    this.framed = false;
  }

  /** Strands sit side by side on screen, so their spacing depends on the zoom. */
  private layTrail(): void {
    const degreesPerPixel = (360 * Math.cos((this.map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom());
    this.lines = this.zone ? strands(this.zone, degreesPerPixel) : [];
  }

  /** Turn the globe so that the whole trail is in view. */
  private turnTo(zone: Zone): void {
    const points = zone.trail.legs.flatMap((l) => l.path);
    if (!points.length) return;
    const lon = points.map((p) => p[0]);
    const lat = points.map((p) => p[1]);
    const small = this.map.getContainer().clientWidth < 760;
    this.map.fitBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], {
      padding: small ? { top: 170, bottom: 30, left: 40, right: 40 } : { top: 80, bottom: 60, left: 190, right: 60 },
      maxZoom: 5.5,
      duration: this.still.matches ? 0 : 900,
    });
  }

  private animate(): void {
    cancelAnimationFrame(this.frame);
    const moving = this.lines.length > 0 && !this.still.matches;
    const step = (ms: number) => {
      this.draw(moving ? ((ms / 1000 / LAP) % 1) * (1 + TAIL) : null);
      if (moving) this.frame = requestAnimationFrame(step);
    };
    step(performance.now());
  }

  /** `time` runs from 0 to 1 + TAIL along every leg; null draws the trail standing still. */
  private draw(time: number | null): void {
    const ends = this.zone?.trail.ends ?? [];
    const perGwh = 1 / Math.max(this.zone?.inflow.gwh ?? 1, 1);
    this.overlay.setProps({
      layers: [
        new PathLayer<Strand>({
          id: "trail",
          data: this.lines,
          getPath: (d) => d.path,
          getColor: (d) => [...d.color, time === null ? 235 : 130],
          getWidth: (d) => d.width,
          widthUnits: "pixels",
          jointRounded: true,
          updateTriggers: { getColor: time === null },
        }),
        ...(time === null
          ? []
          : [
              new TripsLayer<Strand>({
                id: "pulse",
                data: this.lines,
                getPath: (d) => d.path,
                getTimestamps: (d) => d.times,
                getColor: (d) => d.color,
                getWidth: (d) => d.width,
                widthUnits: "pixels",
                currentTime: time,
                trailLength: TAIL,
                fadeTrail: true,
              }),
            ]),
        new ScatterplotLayer<TrailEnd>({
          id: "ends",
          data: ends,
          getPosition: (d) => [...d.at, LIFT],
          getFillColor: (d) => rgb(GROUPS[d.group].color),
          getRadius: (d) => 4 + 14 * Math.sqrt(d.gwh * perGwh),
          radiusUnits: "pixels",
          stroked: true,
          getLineColor: [17, 19, 21],
          getLineWidth: 2,
          lineWidthUnits: "pixels",
        }),
        new TextLayer<TrailEnd>({
          id: "end-names",
          data: this.names,
          getPosition: (d) => [...d.at, LIFT],
          getText: (d) => d.label,
          getSize: 13,
          getColor: [232, 232, 230],
          // Storage and fields share a country's centre, so one name goes above and one below.
          getTextAnchor: (d) => (d.group === "storage" ? "end" : d.group === "fields" ? "start" : "middle"),
          getPixelOffset: (d) => {
            const clear = 9 + 14 * Math.sqrt(d.gwh * perGwh);
            return d.group === "storage" ? [6, -clear - 4] : d.group === "fields" ? [-6, clear + 6] : [0, -clear - 4];
          },
          fontFamily: "IBM Plex Sans",
          fontWeight: 500,
          characterSet: "auto",
          fontSettings: { sdf: true, fontSize: 64, buffer: 12, radius: 16 },
          outlineWidth: 3,
          outlineColor: [17, 19, 21],
        }),
      ],
    });
  }
}
