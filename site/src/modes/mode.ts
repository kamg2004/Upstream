import type { Index, Sources, Status } from "../data";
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
export interface Drawn { picture: Picture; panel: Node[]; places: [string, string][] }
export type Mode = (c: Context) => Promise<Drawn>;

/** Price zones that are larger or smaller than a country. */
const ZONE_OF: Record<string, string> = { DE: "DE_LU", LU: "DE_LU", DK: "DK_1", NO: "NO_2", IT: "IT_NORD" };
export const toZone = (code: string) => ZONE_OF[code] ?? code;
export const toCountry = (code: string) => code.split("_")[0];
export const byName = (a: [string, string], b: [string, string]) => a[1].localeCompare(b[1], "en");
