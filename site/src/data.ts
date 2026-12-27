import type { Form, Group } from "./colours";

/** What the pipeline writes to public/data. Volumes are GWh, shares are fractions. */
export interface Provenance {
  kind: "measured" | "reported" | "calculated";
  source: string;
  url: string;
  date: string;
  note?: string;
}
type Provenances = Record<string, Provenance>;
export type At = [number, number]; // longitude, latitude

export interface Index { updated: string; gas: string[]; prices: string[]; power: string[]; tanks: string[] }

/** What happened the last time a source was asked. */
export type Status = Record<string, { source: string; ok?: boolean; off?: boolean; checked?: string; good?: string | null; until?: string | null }>;
export type Sources = Record<string, { name: string; link: string; licence: string; credit: string; how_often: string }>;

/** Every country, and the parts of the world that have totals of their own. */
export interface World {
  regions: Record<string, string>;
  countries: Record<string, { number: string | null; name: string; region: string; at: At | null }>;
}

export interface Suppliers { rows: { label: string; share: number }[]; months: string[]; doubtful: string[]; prov: string }
/** A row of a panel column. `prov` is a key of Day.provenance. */
export interface Row { label: string; group?: Group; gwh: number; share: number; prov: string; detail?: string; suppliers?: Suppliers }

export interface TrailLeg {
  from: string;
  to: string;
  /** Points to draw through. */
  path: At[];
  /** GWh of this leg that ended up in the chosen country, split by origin. */
  by: Partial<Record<Group, number>>;
}
export interface TrailEnd { label: string; group: Group; at: At; gwh: number }

export interface Zone {
  name: string;
  inflow: { gwh: number; prov: string };
  notes: string[];
  origins: Row[];
  entries: Row[];
  exits: Row[];
  trail: { legs: TrailLeg[]; ends: TrailEnd[] };
}

export interface Flow { from: string; to: string; codes: [string, string]; gwh: number; path: At[]; prov: string }

export interface GasDay {
  date: string;
  provenance: Provenances;
  /** Countries that share another country's gas zone, such as LU to BE. */
  aliases: Record<string, string>;
  zones: Record<string, Zone>;
  flows: Flow[];
}

export interface Tanks {
  date: string;
  provenance: Provenances;
  zones: Record<string, {
    storage?: { full: number; gwh: number; injection: number | null; withdrawal: number | null; quality: string };
    lng?: { full: number; gwh: number; sendOut: number | null; quality: string };
  }>;
}

export interface PriceZone { name: string; avg: number; low: [number, number]; high: [number, number]; points: number[] }
export interface PriceDay {
  date: string;
  provenance: Provenances;
  /** Minutes after midnight at which each price starts. */
  times: number[];
  zones: Record<string, PriceZone>;
  borders: { zones: [string, string]; names: [string, string]; gap: number; gaps: number[] }[];
}
export interface ZoneShapes {
  shapes: GeoJSON.FeatureCollection;
  centres: Record<string, At>;
  borders: { zones: [string, string]; lines: At[][] }[];
}

export interface PowerDay {
  date: string;
  provenance: Provenances;
  total: { gwh: number; prov: string };
  rows: { label: string; form?: Form; gwh: number; share: number; prov: string }[];
  gasShare: number;
  /** The gas-fired part, by where the gas came from. */
  behind: { label: string; group?: Group; share: number; shareOfPower: number; gwh: number; prov: string }[];
  borders: Flow[];
}

export interface Chokepoint { id: string; name: string; at: At; until: string; tankers: number; ships: number }
export interface Ships { until: string; provenance: Provenance; places: Chokepoint[] }

export type MixCountry = Record<Form | "total", (number | null)[]> & {
  name: string;
  at: At | null;
  latest: number;
  shares: Record<Form, (number | null)[]>;
  power: { month: string; total: number; forms: Record<string, number>; shares: Record<string, number> } | null;
};
export interface Mix { years: number[]; forms: Form[]; provenance: Provenances; countries: Record<string, MixCountry> }

/** The rest of the world, and Europe as the same source sees it. Works like Mix. */
export interface WorldMix extends Mix {
  /** Countries that stopped reporting to Eurostat, so that this source is the newer one. */
  replaces: string[];
  /** Million tonnes of coal, per year of `years`. */
  coalTrade: Record<string, Record<"in" | "out", (number | null)[]>>;
}

export type Goods = "oil" | "lng" | "coal";
export interface TradeYear {
  year: number;
  provenance: Provenances;
  goods: Record<Goods, {
    total: number;
    /** How many of the largest flows the whole globe shows, and their share of the total. */
    drawn: number;
    drawnShare: number;
    /** From, to, million tonnes, and 1 when the tonnes were worked out from the value. */
    flows: [string, string, number, 0 | 1][];
    places: Record<string, { in: number; out: number; inRest: number; outRest: number }>;
  }>;
}
export interface TradeTotals { years: number[]; provenance: Provenance; goods: Record<Goods, Record<string, { in: number[]; out: number[] }>> }

export interface Plants {
  forms: Form[];
  countries: string[];
  lon: number[];
  lat: number[];
  form: number[];
  start: number[];
  /** Year of closing, 0 while open. */
  end: number[];
  country: number[];
  mw: number[];
  name: string[];
}
export interface Capacity {
  years: number[];
  forms: Form[];
  provenance: Provenance;
  /** Forms that a place never had are left out. */
  places: Record<string, { gw: Partial<Record<Form, number[]>>; total: number[]; opened: number[]; closed: number[]; noStart: number; noEnd: number }>;
}

export interface Pipeline { name: string; sketch: boolean; lines: At[][] }

export interface SceneNumber { text: string; unit: string; what: string; prov: Provenance }
export interface SceneStep {
  title: string;
  text: string;
  numbers: Record<string, SceneNumber>;
  chart?: { title: string; unit: string; color: string; points: [string, number][]; mark?: { at: string; label: string }; prov: Provenance };
  view: { mode: "origins" | "flows" | "prices"; country?: string; date?: string | null; camera: number[] };
}
export interface Scene { id: string; title: string; summary: string; steps: SceneStep[] }

const cache = new Map<string, Promise<unknown>>();

/** A file the pipeline wrote, or null when it isn't there. */
export function load<T>(path: string): Promise<T | null> {
  let answer = cache.get(path);
  if (!answer) {
    answer = fetch(`${import.meta.env.BASE_URL}data/${path}`).then(
      (r) => (r.ok ? r.json() : null),
      () => null,
    ).catch(() => null);
    cache.set(path, answer);
  }
  return answer as Promise<T | null>;
}

export const loadWorld = async (): Promise<World> => (await load<World>("countries.json")) ?? { regions: {}, countries: {} };
export const loadGas = (date: string) => load<GasDay>(`origins/${date}.json`);
