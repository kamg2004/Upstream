import type { At, Index, Sources, Status, World } from "../data";
import type { Picture } from "../map";
import type { View } from "../state";

export interface Context {
  view: View;
  /** The day this mode shows, or "" when it has none. */
  date: string;
  index: Index;
  status: Status | null;
  sources: Sources | null;
  change: (part: Partial<View>) => void;
}

/** What a mode puts on the page: the globe, the panel, and who can be chosen. */
export interface Drawn {
  picture: Picture;
  panel: Node[];
  places: [string, string][];
  /** This view goes by year, although its mode has days. */
  yearly?: boolean;
}
export type Mode = (c: Context) => Promise<Drawn>;

/** Price zones that are larger or smaller than a country. */
const ZONE_OF: Record<string, string> = { DE: "DE_LU", LU: "DE_LU", DK: "DK_1", NO: "NO_2", IT: "IT_NORD" };
export const toZone = (code: string) => ZONE_OF[code] ?? code;
export const toCountry = (code: string) => code.split("_")[0];
export const byName = (a: [string, string], b: [string, string]) => a[1].localeCompare(b[1], "en");

/** Where the camera goes for each part of the world. The whole world has no box, only a view from far away. */
const BOXES: Record<string, At[]> = {
  all: [[-9, 37], [27, 64]], africa: [[-17, -34], [50, 36]], americas: [[-120, -40], [-40, 55]],
  asia: [[45, -8], [140, 50]], oceania: [[114, -45], [178, 0]],
};
/** The part of the world that a country or region is in, to turn the globe to. */
export function lookAt(world: World, place: string): { region: string; fit?: At[]; whole?: true } {
  const region = place in world.regions ? place : world.countries[place]?.region ?? "all";
  const at = world.countries[place]?.at;
  if (at && region !== "all") return { region: place, fit: [[at[0] - 22, at[1] - 16], [at[0] + 22, at[1] + 16]] };
  return region === "world" ? { region, whole: true } : { region, fit: BOXES[region] };
}
/** The parts of the world first, then the countries by name. */
export const withRegions = (world: World, codes: string[]): [string, string][] => [
  ...Object.entries(world.regions),
  ...codes.filter((c) => c in world.countries).map((c): [string, string] => [c, world.countries[c].name]).sort(byName),
];
