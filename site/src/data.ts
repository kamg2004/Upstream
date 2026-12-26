import type { Group } from "./origins";

/** What the pipeline writes to public/data. Volumes are GWh per gas day, shares are fractions. */
export interface Index { days: string[]; countries: string[] }

export interface Provenance {
  kind: "measured" | "reported" | "calculated";
  source: string;
  url: string;
  date: string;
  note?: string;
}

/** A row of a panel column. `prov` is a key of Day.provenance. */
export interface Row { label: string; group?: Group; gwh: number; share: number; prov: string; detail?: string }

export interface TrailLeg {
  from: string;
  to: string;
  /** Points to draw through, as [longitude, latitude]. */
  path: [number, number][];
  /** GWh of this leg that ended up in the chosen country, split by origin. */
  by: Partial<Record<Group, number>>;
}

export interface TrailEnd { label: string; group: Group; at: [number, number]; gwh: number }

export interface Zone {
  name: string;
  inflow: { gwh: number; prov: string };
  notes: string[];
  origins: Row[];
  entries: Row[];
  exits: Row[];
  trail: { legs: TrailLeg[]; ends: TrailEnd[] };
}

export interface Day {
  date: string;
  retrieved: string;
  provenance: Record<string, Provenance>;
  /** Countries that share another country's gas zone, such as LU to BE. */
  aliases: Record<string, string>;
  zones: Record<string, Zone>;
}

const cache = new Map<string, Promise<Day | null>>();

async function get<T>(path: string): Promise<T | null> {
  try {
    const answer = await fetch(`${import.meta.env.BASE_URL}data/${path}`);
    return answer.ok ? ((await answer.json()) as T) : null;
  } catch {
    return null;
  }
}

export const loadIndex = () => get<Index>("index.json");

export function loadDay(date: string): Promise<Day | null> {
  let day = cache.get(date);
  if (!day) cache.set(date, (day = get<Day>(`origins/${date}.json`)));
  return day;
}
