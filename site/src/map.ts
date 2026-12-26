import { MapLibreOverlay } from "@deck.gl/maplibre";
import type { Layer } from "@deck.gl/core";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { LngLat, Map as GlobeMap, Marker, setWorkerUrl, type LngLatLike } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import atlasUrl from "world-atlas/countries-50m.json?url";
import type { Position } from "geojson";
import { loadWorld, type At, type ZoneShapes } from "./data";
import { FLOWS, priceColour, rgb } from "./colours";
import { along, ease, onStill, sparks, still, stream, StreamLayer, type Strand } from "./motion";

setWorkerUrl(workerUrl);

const TRACE = 1.8; // seconds for a trail to run back to its furthest origin
const GLIDE = 0.6; // seconds for widths, heights and plants to reach their new size
const LIFT = 4000; // metres; keeps dots above the lines that end in them, and those above the pipelines
export const RISE = 1900; // metres of height per €/MWh

export interface Line {
  /** Stays the same from day to day, so that the width can glide. */
  key: string;
  path: At[];
  /** Colours side by side, each as wide as its volume. */
  parts: { color: string; volume: number }[];
  /** The path already follows the globe, so it isn't smoothed any further. */
  exact?: boolean;
  /** Drawn back, because it doesn't touch the chosen country. */
  faint?: boolean;
  /** Degrees along the trail from the chosen country to the end of this line. */
  back?: number;
}
export interface Dot {
  at: At;
  color: string;
  radius: number;
  label?: string;
  anchor?: "start" | "middle" | "end";
  below?: boolean;
  /** The price zone whose block this name stands on. */
  zone?: string;
  /** Degrees along the trail from the chosen country. */
  back?: number;
  /** Ships a day; each one lights a spark. */
  ships?: number;
  hollow?: boolean;
}
/** `draw` makes the ring, or brings the one from another year up to date. */
export interface Donut { code: string; at: At; name: string; draw: (old: SVGElement | null) => SVGElement }
export interface Picture {
  /** The same key keeps the camera where it is. */
  frame: string;
  fit?: At[];
  /** Step back until the whole globe is in view, instead of turning to `fit`. A point turns it that way. */
  whole?: true | At;
  chosen?: string;
  /** Codes that a click can choose. */
  open: Set<string>;
  lines?: Line[];
  /** Pixels of width per GWh. */
  scale?: number;
  /** GWh per light on the lines. */
  light?: number;
  /** Trace the lines back from the chosen country when it is picked. */
  trace?: boolean;
  /** Layers that change with `key`, such as power plants with the year. `done` runs from 0 to 1. */
  changes?: { key: string; layers: (done: number) => Layer[] };
  /** Seconds in which this picture replaces the one before. */
  glide?: number;
  dots?: Dot[];
  /** Layers that stand still underneath, such as pipelines and power plants. */
  under?: Layer[];
  prices?: { shapes: ZoneShapes; of: Record<string, number>; gaps: { zones: [string, string]; gap: number }[] };
  donuts?: Donut[];
}

/**
 * One strand per part of every line, side by side. While a new day glides in,
 * `was` holds the widths it started from and `glide` runs from 0 to 1.
 */
function strands({ lines = [], scale = 1, light = 1 }: Picture, degreesPerPixel: number, was: Map<string, number>, glide: number): [Strand[], Map<string, number>] {
  const out: Strand[] = [];
  const widths = new Map<string, number>();
  for (const line of lines) {
    const wide = line.parts.map((part) => {
      const id = `${line.key}/${part.color}`;
      const before = was.get(id) ?? 0;
      const width = Math.max(before + (part.volume * scale - before) * glide, 0.9);
      widths.set(id, width);
      return width;
    });
    let edge = -wide.reduce((sum, w) => sum + w, 0) / 2;
    line.parts.forEach((part, i) => {
      const w = wide[i];
      const path = shift(line.exact ? line.path : curve(line.path), (edge + w / 2) * degreesPerPixel).map(([x, y]): [number, number, number] => [x, y, LIFT / 2]);
      const length = along(path);
      out.push({
        path, along: length, color: rgb(part.color), width: w, faint: line.faint ?? false,
        stream: stream(part.volume, light, Math.max(part.volume * scale, 0.9), out.length, (line.back ?? 0) + length[length.length - 1]),
      });
      edge += w;
    });
  }
  return [out, widths];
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
  private widths = new Map<string, number>();
  private oldWidths = new Map<string, number>();
  private heights: Record<string, number> = {};
  private oldHeights: Record<string, number> = {};
  private markers = new Map<string, { marker: Marker; image: SVGElement; name: string }>();
  private borders: { path: [number, number, number][]; gap: number }[] = [];
  /** When this picture came, when its trail starts, and when its lights began to move. */
  private since = 0;
  private traceFrom = 0;
  private epoch = 0;
  private change = { key: "", since: 0 };
  private furthest = 0;
  private laidAt = 0;
  private opening = false;
  private framed: boolean;
  private lastFrame = "";
  private frame = 0;
  readonly ready: Promise<void>;

  constructor(container: HTMLElement, camera: number[] | null, private onPick: (code: string) => void, onMove: (camera: number[]) => void) {
    // The first visit starts with the whole globe and flies in; a shared view keeps its own camera.
    const [lon, lat, zoom, bearing, pitch] = camera ?? [-20, 25, 1.2, 0, 0];
    this.framed = camera !== null;
    this.opening = camera === null;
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
    onStill(() => this.animate());
  }

  private async start(onMove: (camera: number[]) => void): Promise<void> {
    const [atlas, world] = await Promise.all([
      fetch(atlasUrl).then((r) => r.json() as Promise<Topology<{ countries: GeometryCollection }>>),
      loadWorld(),
      this.map.once("load"),
    ]);
    const codes = new Map(Object.entries(world.countries).map(([code, c]) => [c.number, code]));
    const shapes = feature(atlas, atlas.objects.countries);
    for (const f of shapes.features) {
      f.properties = { code: codes.get(String(f.id)) ?? ((f.properties as { name?: string })?.name === "Kosovo" ? "XK" : "") };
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
    this.map.on("zoomend", () => this.animate());
    this.map.on("moveend", () => {
      const c = this.map.getCenter();
      onMove([c.lng, c.lat, this.map.getZoom(), this.map.getBearing(), this.map.getPitch()]);
    });
  }

  async show(picture: Picture, camera?: number[]): Promise<void> {
    await this.ready;
    const now = performance.now();
    const moved = picture.frame !== this.lastFrame;
    this.picture = picture;
    this.since = now;
    if (moved) this.epoch = now;
    this.traceFrom = !picture.trace ? -Infinity : moved ? now + 350 : this.traceFrom;
    this.furthest = Math.max(0, ...(picture.lines ?? []).map((l) => (l.back ?? 0) + along(l.path).at(-1)! * 1.05)) + 1;
    // A trail that is traced back has its full width at once; any other line grows from what it was.
    this.oldWidths = picture.trace && moved ? new Map((picture.lines ?? []).flatMap((l) => l.parts.map((p): [string, number] => [`${l.key}/${p.color}`, p.volume * (picture.scale ?? 1)]))) : this.widths;
    this.oldHeights = picture.prices ? { ...this.heights } : {};
    if (!picture.prices) this.heights = {};
    if (picture.changes?.key !== this.change.key) this.change = { key: picture.changes?.key ?? "", since: now };
    this.map.setFilter("chosen", ["==", ["get", "code"], picture.chosen ?? "-"]);
    this.showPrices();
    this.showDonuts();
    this.animate();
    if (camera) this.fly(camera);
    else if (moved && !this.framed) this.turnTo(picture);
    this.framed = false;
    this.lastFrame = camera ? "" : picture.frame;
  }

  private fly([lng, lat, zoom, bearing, pitch]: number[]): void {
    const small = this.map.getContainer().clientWidth < 760;
    this.go({ center: [lng, lat], zoom: small ? zoom - 0.7 : zoom, bearing, pitch }, 2600);
  }

  /** One flight for every change of view: it climbs a little on long ways and eases in and out. */
  private go(to: { center: LngLatLike; zoom: number; bearing: number; pitch: number }, duration: number): void {
    if (still()) this.map.jumpTo(to);
    else this.map.flyTo({ ...to, duration, curve: 1.25, easing: ease, essential: true });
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
  }

  /** Brings the blocks, and the light on their borders, to where they are between two moments. */
  private raise(glide: number): void {
    const p = this.picture.prices;
    if (!p) return;
    for (const f of p.shapes.shapes.features) {
      const zone = String(f.properties?.zone);
      const price = p.of[zone];
      if (price === undefined) {
        delete this.heights[zone];
        this.map.setFeatureState({ source: "zones", id: zone }, { color: "#2f3336", height: 0 });
        continue;
      }
      const before = this.oldHeights[zone] ?? 0;
      const at = (this.heights[zone] = before + (price - before) * glide);
      this.map.setFeatureState({ source: "zones", id: zone }, { color: priceColour(at), height: Math.max(at, 0) * RISE });
    }
    const gaps = new Map(p.gaps.map((g) => [g.zones.join(), g.gap]));
    this.borders = p.shapes.borders.flatMap((b) => {
      const gap = gaps.get(b.zones.join());
      if (gap === undefined) return [];
      const height = Math.max(this.heights[b.zones[0]] ?? 0, this.heights[b.zones[1]] ?? 0, 0) * RISE + 12000;
      return b.lines.map((line) => ({ path: line.map(([x, y]) => [x, y, height] as [number, number, number]), gap }));
    });
  }

  private showDonuts(): void {
    const wanted = new Map((this.picture.donuts ?? []).map((d) => [d.code, d]));
    for (const [code, m] of this.markers)
      if (!wanted.has(code)) {
        m.marker.remove();
        this.markers.delete(code);
      }
    for (const [code, d] of wanted) {
      const there = this.markers.get(code);
      if (there) {
        d.draw(there.image); // the same ring, so that its arcs can glide
        continue;
      }
      const image = d.draw(null);
      const node = document.createElement("div");
      node.className = "donut";
      node.title = d.name;
      node.append(image);
      node.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onPick(code);
      });
      this.markers.set(code, { marker: new Marker({ element: node, opacityWhenCovered: "0" }).setLngLat(d.at).addTo(this.map), image, name: d.name });
    }
  }

  /** Strands sit side by side on screen, so their spacing depends on the zoom. */
  private layLines(glide: number): void {
    const degreesPerPixel = (360 * Math.cos((this.map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom());
    [this.strands, this.widths] = strands(this.picture, degreesPerPixel, this.oldWidths, glide);
    this.laidAt = this.map.getZoom();
  }

  /** Turn the globe so that everything that matters is in view. */
  private turnTo({ fit, whole, prices }: Picture): void {
    if (whole) {
      // Without a point it stays above the same meridian, so the reader keeps their bearings.
      const center: At = whole === true ? [this.map.getCenter().lng, 18] : [whole[0], whole[1] * 0.7];
      this.go({ center, zoom: innerWidth < 760 ? 1 : 1.7, bearing: 0, pitch: 0 }, this.opening ? 3200 : 1800);
      this.opening = false;
      return;
    }
    if (!fit?.length) return;
    const lon = fit.map((p) => p[0]);
    const lat = fit.map((p) => p[1]);
    const small = innerWidth < 760;
    const to = this.map.cameraForBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], {
      padding: small ? { top: 30, bottom: 30, left: 40, right: 40 } : { top: 150, bottom: 60, left: 60, right: 60 },
      maxZoom: 5.5,
      bearing: 0,
    });
    if (!to?.center || to.zoom === undefined) return;
    // On the globe the answer is a little too close, and it leaves no room for the header.
    const zoom = to.zoom - (prices ? 0 : 0.2);
    const { lng, lat: middle } = LngLat.convert(to.center);
    const up = small || prices ? 0 : (45 * 360 * Math.cos((middle * Math.PI) / 180)) / (512 * 2 ** zoom);
    this.go({ center: [lng, middle + up], zoom, bearing: 0, pitch: prices ? 50 : 0 }, this.opening ? 3200 : 1500);
    this.opening = false;
  }

  private animate(): void {
    cancelAnimationFrame(this.frame);
    let last = -1; // how far the glide had come in the frame before
    const step = (now: number) => {
      const calm = still();
      const glide = calm ? 1 : ease((now - this.since) / 1000 / (this.picture.glide ?? GLIDE));
      const changed = calm ? 1 : ease((now - this.change.since) / 1000 / GLIDE);
      const traced = calm ? 1 : (now - this.traceFrom) / 1000 / TRACE;
      if (glide !== last) this.raise(glide);
      if (glide !== last || Math.abs(this.map.getZoom() - this.laidAt) > 0.01) this.layLines(glide);
      last = glide;
      this.draw(calm ? null : Math.max(now - this.epoch, 0) / 1000, glide, changed, traced >= 1 ? 1e6 : ease(traced) * this.furthest);
      const flowing = this.strands.length > 0 || (this.picture.dots ?? []).some((d) => d.ships);
      if (!calm && (flowing || glide < 1 || changed < 1)) this.frame = requestAnimationFrame(step);
    };
    step(performance.now());
  }

  /** Borders glow by how far the prices on either side lie apart. */
  private glow(): Layer[] {
    if (!this.picture.prices) return [];
    const data = this.borders;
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
    }));
  }

  /** `time` is in seconds, or null to stand still. `front` is how far the trail has been traced back, in degrees. */
  private draw(time: number | null, glide: number, changed: number, front: number): void {
    const reached = (d: Dot) => d.back === undefined || d.back + 0.4 <= front;
    const dots = (this.picture.dots ?? []).filter(reached);
    const named = dots.filter((d) => d.label);
    const grown = (d: Dot) => ease((front - (d.back ?? 0)) / 1.5 + (d.back === undefined ? 1 : 0));
    const ink: [number, number, number] = [17, 19, 21];
    const height = (d: Dot) => (d.zone ? Math.max(this.heights[d.zone] ?? 0, 0) * RISE + 9000 : LIFT);
    const line = { data: this.strands, getPath: (d: Strand) => d.path, widthUnits: "pixels", jointRounded: true, front } as const;
    const lit = time === null ? [] : sparks(dots.filter((d) => d.ships).map((d) => ({ at: d.at, radius: d.radius, ships: d.ships! })), time);
    this.overlay.setProps({
      layers: [
        ...(this.picture.under ?? []),
        ...(this.picture.changes?.layers(changed) ?? []),
        ...this.glow(),
        new StreamLayer({
          ...line,
          id: "lines",
          getColor: (d) => [...d.color, d.faint ? 60 : time === null ? 235 : 105],
          getWidth: (d) => d.width,
          updateTriggers: { getColor: time === null },
        }),
        // A soft light under each bright one. Lines with several lanes are bright enough without.
        time !== null && new StreamLayer({
          ...line,
          id: "shine",
          lights: 2,
          time,
          getColor: (d) => [...d.color, d.stream[1] > 1 ? 0 : d.faint ? 25 : 130],
          getWidth: (d) => d.width + 9,
        }),
        time !== null && new StreamLayer({
          ...line,
          id: "lights",
          lights: 1,
          time,
          getColor: (d) => [...d.color, d.faint ? 90 : 255],
          getWidth: (d) => Math.max(d.width, 2.6), // a single light on a thin line has to stay visible
        }),
        new ScatterplotLayer<Dot>({
          id: "dots",
          data: dots.filter((d) => d.radius > 0),
          updateTriggers: { getRadius: front },
          getPosition: (d) => [...d.at, LIFT],
          getFillColor: (d) => [...rgb(d.color), d.hollow ? 40 : 255],
          getRadius: (d) => d.radius * grown(d),
          radiusUnits: "pixels",
          stroked: true,
          getLineColor: (d) => (d.hollow ? rgb(d.color) : ink),
          getLineWidth: (d) => (d.hollow ? 1.5 : 2),
          lineWidthUnits: "pixels",
        }),
        new ScatterplotLayer<(typeof lit)[number]>({
          id: "sparks",
          data: lit,
          getPosition: (d) => [...d.at, LIFT],
          getRadius: 1.6,
          radiusUnits: "pixels",
          getPixelOffset: (d) => d.offset,
          getFillColor: (d) => [...rgb(FLOWS.ships), 255 * d.alpha],
        }),
        new TextLayer<Dot>({
          id: "names",
          data: this.sameNames(named),
          getPosition: (d) => [...d.at, height(d)],
          updateTriggers: { getPosition: glide },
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

  /** The list from the frame before when nothing was added, because laying out text again is slow. */
  private sameNames(now: Dot[]): Dot[] {
    if (now.length !== this.names.length || now.some((d, i) => d !== this.names[i])) this.names = now;
    return this.names;
  }
  private names: Dot[] = [];
}
