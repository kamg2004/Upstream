import { MapLibreOverlay } from "@deck.gl/maplibre";
import type { Layer } from "@deck.gl/core";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { TripsLayer } from "@deck.gl/geo-layers";
import { Map as GlobeMap, Marker, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import atlasUrl from "world-atlas/countries-50m.json?url";
import type { Position } from "geojson";
import type { At, ZoneShapes } from "./data";
import { priceColour, rgb } from "./colours";

setWorkerUrl(workerUrl);

/** ISO 3166 numeric codes, as world-atlas uses them. Kosovo has no code there, only a name. */
const NUMERIC: Record<string, string> = {
  "008": "AL", "040": "AT", "056": "BE", "070": "BA", "100": "BG", "112": "BY", "191": "HR", "196": "CY", "203": "CZ",
  "208": "DK", "233": "EE", "246": "FI", "250": "FR", "268": "GE", "276": "DE", "300": "GR", "348": "HU", "352": "IS",
  "372": "IE", "380": "IT", "428": "LV", "440": "LT", "442": "LU", "470": "MT", "498": "MD", "499": "ME", "528": "NL",
  "578": "NO", "616": "PL", "620": "PT", "642": "RO", "643": "RU", "688": "RS", "703": "SK", "705": "SI", "724": "ES",
  "752": "SE", "756": "CH", "792": "TR", "804": "UA", "807": "MK", "826": "UK",
};

const LAP = 6; // seconds for a pulse to run along a line
const TAIL = 0.35;
const LIFT = 4000; // metres; keeps dots above the lines that end in them, and those above the pipelines
export const RISE = 1900; // metres of height per €/MWh

export interface Line {
  path: At[];
  /** Colours side by side, each as wide as its volume. */
  parts: { color: string; volume: number }[];
  /** Drawn back, because it doesn't touch the chosen country. */
  faint?: boolean;
}
export interface Dot {
  at: At;
  color: string;
  radius: number;
  label?: string;
  anchor?: "start" | "middle" | "end";
  below?: boolean;
  /** Metres above the ground, for names on top of price blocks. */
  height?: number;
  hollow?: boolean;
}
export interface Donut { code: string; at: At; size: number; image: Element; name: string }
export interface Picture {
  /** The same key keeps the camera where it is. */
  frame: string;
  fit?: At[];
  chosen?: string;
  /** Codes that a click can choose. */
  open: Set<string>;
  lines?: Line[];
  /** Pixels of width per GWh. */
  scale?: number;
  dots?: Dot[];
  /** Layers that stand still underneath, such as pipelines and power plants. */
  under?: Layer[];
  prices?: { shapes: ZoneShapes; of: Record<string, number>; gaps: { zones: [string, string]; gap: number }[] };
  donuts?: Donut[];
}

interface Strand { path: [number, number, number][]; times: number[]; color: [number, number, number]; width: number; faint: boolean }

/** One strand per part of every line, side by side. */
function strands(lines: Line[], scale: number, degreesPerPixel: number): Strand[] {
  const out: Strand[] = [];
  for (const line of lines) {
    const width = (volume: number) => Math.max(volume * scale, 0.9);
    const total = line.parts.reduce((sum, p) => sum + width(p.volume), 0);
    let edge = -total / 2;
    for (const part of line.parts) {
      const w = width(part.volume);
      const path = shift(curve(line.path), (edge + w / 2) * degreesPerPixel).map(([x, y]): [number, number, number] => [x, y, LIFT / 2]);
      out.push({ path, times: path.map((_, i) => i / (path.length - 1)), color: rgb(part.color), width: w, faint: line.faint ?? false });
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
function curve(points: At[]): At[] {
  if (points.length < 2) return points;
  const p = [points[0], ...points, points[points.length - 1]];
  const out: At[] = [];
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
function shift(path: At[], by: number): At[] {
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

const EMPTY: Picture = { frame: "", open: new Set() };

export class Globe {
  private map: GlobeMap;
  private overlay = new MapLibreOverlay({ interleaved: true, layers: [] });
  private picture = EMPTY;
  private strands: Strand[] = [];
  private markers: Marker[] = [];
  private framed: boolean;
  private lastFrame = "";
  private frame = 0;
  private still = matchMedia("(prefers-reduced-motion: reduce)");
  readonly ready: Promise<void>;

  constructor(container: HTMLElement, camera: number[] | null, private onPick: (code: string) => void, onMove: (camera: number[]) => void) {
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
      maxZoom: 9,
      attributionControl: false,
      style: {
        version: 8,
        projection: { type: "globe" },
        sources: {},
        layers: [{ id: "sea", type: "background", paint: { "background-color": "#14171a" } }],
      },
    });
    this.ready = this.start(onMove);
    this.still.addEventListener("change", () => this.animate());
  }

  private async start(onMove: (camera: number[]) => void): Promise<void> {
    const [atlas] = await Promise.all([
      fetch(atlasUrl).then((r) => r.json() as Promise<Topology<{ countries: GeometryCollection }>>),
      this.map.once("load"),
    ]);
    const shapes = feature(atlas, atlas.objects.countries);
    for (const f of shapes.features) {
      f.properties = { code: NUMERIC[String(f.id)] ?? ((f.properties as { name?: string })?.name === "Kosovo" ? "XK" : "") };
      if (f.geometry.type === "Polygon") f.geometry.coordinates = f.geometry.coordinates.map(unwrap);
      if (f.geometry.type === "MultiPolygon") f.geometry.coordinates = f.geometry.coordinates.map((p) => p.map(unwrap));
    }
    this.map.addSource("countries", { type: "geojson", data: shapes });
    this.map.addLayer({ id: "land", type: "fill", source: "countries", paint: { "fill-color": "#24272a", "fill-antialias": false } });
    this.map.addLayer({ id: "chosen", type: "fill", source: "countries", filter: ["==", ["get", "code"], "-"], paint: { "fill-color": "#3a3f44" } });
    this.map.addLayer({ id: "borders", type: "line", source: "countries", paint: { "line-color": "#14171a", "line-width": 1 } });
    this.map.addControl(this.overlay);

    const under = (point: { x: number; y: number }) => {
      const layers = ["zones", "land"].filter((l) => this.map.getLayer(l) && this.map.getLayoutProperty(l, "visibility") !== "none");
      for (const f of this.map.queryRenderedFeatures([point.x, point.y], { layers })) {
        const code = String(f.properties.zone ?? f.properties.code ?? "");
        if (this.picture.open.has(code)) return code;
      }
      return null;
    };
    this.map.on("click", (e) => {
      const code = under(e.point);
      if (code) this.onPick(code);
    });
    this.map.on("mousemove", (e) => (this.map.getCanvas().style.cursor = under(e.point) ? "pointer" : ""));
    this.map.on("zoomend", () => {
      this.layLines();
      this.animate();
    });
    this.map.on("moveend", () => {
      const c = this.map.getCenter();
      onMove([c.lng, c.lat, this.map.getZoom(), this.map.getBearing(), this.map.getPitch()]);
    });
  }

  async show(picture: Picture, camera?: number[]): Promise<void> {
    await this.ready;
    this.picture = picture;
    this.map.setFilter("chosen", ["==", ["get", "code"], picture.chosen ?? "-"]);
    this.showPrices();
    this.showDonuts();
    this.layLines();
    this.animate();
    if (camera) this.fly(camera);
    else if (picture.frame !== this.lastFrame && !this.framed) this.turnTo(picture);
    this.framed = false;
    this.lastFrame = camera ? "" : picture.frame;
  }

  private fly([lng, lat, zoom, bearing, pitch]: number[]): void {
    const small = this.map.getContainer().clientWidth < 760;
    this.map.flyTo({ center: [lng, lat], zoom: small ? zoom - 0.7 : zoom, bearing, pitch, duration: this.still.matches ? 0 : 2600 });
  }

  /** Price zones as blocks. They rise in the style's own 3D layer, so that they hide what is behind them. */
  private showPrices(): void {
    const p = this.picture.prices;
    const there = this.map.getLayer("zones");
    if (!p) {
      if (there) this.map.setLayoutProperty("zones", "visibility", "none");
      return;
    }
    if (!there) {
      this.map.addSource("zones", { type: "geojson", data: p.shapes.shapes, promoteId: "zone" });
      this.map.addLayer({
        id: "zones",
        type: "fill-extrusion",
        source: "zones",
        paint: {
          "fill-extrusion-color": ["to-color", ["coalesce", ["feature-state", "color"], "#2f3336"]],
          "fill-extrusion-height": ["coalesce", ["feature-state", "height"], 0],
          "fill-extrusion-opacity": 0.92,
          "fill-extrusion-vertical-gradient": true,
        },
      });
    }
    this.map.setLayoutProperty("zones", "visibility", "visible");
    for (const f of p.shapes.shapes.features) {
      const zone = String(f.properties?.zone);
      const price = p.of[zone];
      this.map.setFeatureState({ source: "zones", id: zone }, price === undefined ? { color: "#2f3336", height: 0 } : { color: priceColour(price), height: Math.max(price, 0) * RISE });
    }
  }

  private showDonuts(): void {
    for (const m of this.markers) m.remove();
    this.markers = (this.picture.donuts ?? []).map((d) => {
      const node = document.createElement("div");
      node.className = "donut";
      node.title = d.name;
      node.append(d.image);
      node.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onPick(d.code);
      });
      return new Marker({ element: node, opacityWhenCovered: "0" }).setLngLat(d.at).addTo(this.map);
    });
  }

  /** Strands sit side by side on screen, so their spacing depends on the zoom. */
  private layLines(): void {
    const degreesPerPixel = (360 * Math.cos((this.map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom());
    this.strands = strands(this.picture.lines ?? [], this.picture.scale ?? 1, degreesPerPixel);
  }

  /** Turn the globe so that everything that matters is in view. */
  private turnTo({ fit, prices }: Picture): void {
    if (!fit?.length) return;
    const lon = fit.map((p) => p[0]);
    const lat = fit.map((p) => p[1]);
    const small = this.map.getContainer().clientWidth < 760;
    this.map.fitBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], {
      padding: small ? { top: 30, bottom: 30, left: 40, right: 40 } : { top: 150, bottom: 60, left: 60, right: 60 },
      maxZoom: 5.5,
      pitch: prices ? 50 : 0,
      bearing: 0,
      duration: this.still.matches ? 0 : 900,
    });
  }

  private animate(): void {
    cancelAnimationFrame(this.frame);
    const moving = this.strands.length > 0 && !this.still.matches;
    const step = (ms: number) => {
      this.draw(moving ? ((ms / 1000 / LAP) % 1) * (1 + TAIL) : null);
      if (moving) this.frame = requestAnimationFrame(step);
    };
    step(performance.now());
  }

  /** Borders glow by how far the prices on either side lie apart. */
  private glow(): Layer[] {
    const p = this.picture.prices;
    if (!p) return [];
    const gaps = new Map(p.gaps.map((g) => [g.zones.join(), g.gap]));
    const data = p.shapes.borders.flatMap((b) => {
      const gap = gaps.get(b.zones.join());
      if (gap === undefined) return [];
      const height = Math.max(p.of[b.zones[0]] ?? 0, p.of[b.zones[1]] ?? 0, 0) * RISE + 12000;
      return b.lines.map((line) => ({ path: line.map(([x, y]) => [x, y, height] as [number, number, number]), gap }));
    });
    const strength = (gap: number) => Math.min(gap / 100, 1);
    // A wide faint line under a narrow bright one reads as light.
    return [[9, 70], [2.5, 255]].map(([width, alpha], i) => new PathLayer<(typeof data)[number]>({
      id: `glow-${i}`,
      data,
      getPath: (d) => d.path,
      getColor: (d) => [255, 246, 220, alpha * strength(d.gap)],
      getWidth: (d) => width * (0.4 + 0.6 * strength(d.gap)),
      widthUnits: "pixels",
      jointRounded: true,
      capRounded: true,
      updateTriggers: { getPath: data, getColor: data, getWidth: data },
    }));
  }

  /** `time` runs from 0 to 1 + TAIL along every line; null draws the lines standing still. */
  private draw(time: number | null): void {
    const dots = this.picture.dots ?? [];
    const named = dots.filter((d) => d.label);
    const ink: [number, number, number] = [17, 19, 21];
    this.overlay.setProps({
      layers: [
        ...(this.picture.under ?? []),
        ...this.glow(),
        new PathLayer<Strand>({
          id: "lines",
          data: this.strands,
          getPath: (d) => d.path,
          getColor: (d) => [...d.color, d.faint ? 60 : time === null ? 235 : 130],
          getWidth: (d) => d.width,
          widthUnits: "pixels",
          jointRounded: true,
          updateTriggers: { getColor: time === null },
        }),
        time !== null && new TripsLayer<Strand>({
          id: "pulse",
          data: this.strands,
          getPath: (d) => d.path,
          getTimestamps: (d) => d.times,
          getColor: (d) => (d.faint ? (d.color.map((c) => c * 0.45) as [number, number, number]) : d.color),
          getWidth: (d) => d.width,
          widthUnits: "pixels",
          currentTime: time,
          trailLength: TAIL,
          fadeTrail: true,
        }),
        new ScatterplotLayer<Dot>({
          id: "dots",
          data: dots.filter((d) => d.radius > 0),
          getPosition: (d) => [...d.at, LIFT],
          getFillColor: (d) => [...rgb(d.color), d.hollow ? 40 : 255],
          getRadius: (d) => d.radius,
          radiusUnits: "pixels",
          stroked: true,
          getLineColor: (d) => (d.hollow ? rgb(d.color) : ink),
          getLineWidth: (d) => (d.hollow ? 1.5 : 2),
          lineWidthUnits: "pixels",
        }),
        new TextLayer<Dot>({
          id: "names",
          data: named,
          getPosition: (d) => [...d.at, d.height ?? LIFT],
          getText: (d) => d.label!,
          getSize: 13,
          getColor: [232, 232, 230],
          getTextAnchor: (d) => d.anchor ?? "middle",
          getPixelOffset: (d) => {
            const x = d.anchor === "end" ? 6 : d.anchor === "start" ? -6 : 0;
            return d.below ? [x, d.radius + 11] : [x, -d.radius - 9];
          },
          fontFamily: "IBM Plex Sans",
          fontWeight: 500,
          characterSet: "auto",
          fontSettings: { sdf: true, fontSize: 64, buffer: 12, radius: 16 },
          outlineWidth: 3,
          outlineColor: ink,
        }),
      ],
    });
  }
}
