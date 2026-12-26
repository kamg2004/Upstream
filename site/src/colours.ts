/** The one place where origins and energy forms get their colour, name and order. */
export type Group =
  | "norway" | "lng" | "storage" | "fields" | "algeria" | "libya"
  | "azerbaijan" | "russia" | "ukraine" | "unexplained";

export const GROUPS: Record<Group, { label: string; color: string }> = {
  norway: { label: "Norway", color: "#338ced" },
  lng: { label: "LNG", color: "#e76624" },
  storage: { label: "Storage", color: "#a3a3a0" },
  fields: { label: "Own fields", color: "#00a888" },
  algeria: { label: "Algeria", color: "#d28e05" },
  libya: { label: "Libya", color: "#e24d8b" },
  azerbaijan: { label: "Azerbaijan", color: "#0aac23" },
  russia: { label: "Russia", color: "#9887ef" },
  ukraine: { label: "Ukraine", color: "#eb6263" },
  unexplained: { label: "Unexplained", color: "#5c5c5a" },
};

/** In stacking order, so that neighbours stay easy to tell apart. */
export const FORMS = {
  hydro: { label: "Hydro", color: "#338ced" },
  gas: { label: "Gas", color: "#e76624" },
  wind: { label: "Wind", color: "#00a888" },
  solar: { label: "Solar", color: "#d28e05" },
  nuclear: { label: "Nuclear", color: "#e24d8b" },
  biomass: { label: "Biomass", color: "#0aac23" },
  oil: { label: "Oil", color: "#9887ef" },
  coal: { label: "Coal", color: "#a3a3a0" },
  other: { label: "Other", color: "#5c5c5a" },
  stored: { label: "Batteries and pumped storage", color: "#7c8184" },
  imports: { label: "Power bought from abroad", color: "#cfd3d6" },
} as const;
export type Form = keyof typeof FORMS;
export const FORM_ORDER = Object.keys(FORMS) as Form[];

/** Flows mode shows two things that move. Gas keeps its colour as an energy form. */
export const FLOWS = { gas: FORMS.gas.color, power: "#7fd6ea", ships: "#cfd3d6" };

/** The yearly trade: each good has the colour of its energy form. */
export const GOODS = {
  oil: { label: "Crude oil", color: FORMS.oil.color },
  lng: { label: "LNG", color: GROUPS.lng.color },
  coal: { label: "Coal", color: FORMS.coal.color },
};

/** Prices run along one hue, from dark to light. */
export const PRICE_RAMP: [number, string][] = [[0, "#4a3413"], [50, "#85601f"], [100, "#bd8a2f"], [150, "#e6b551"], [200, "#ffe09a"]];

export const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

export function priceColour(price: number): string {
  const at = Math.min(Math.max(price, 0), 200);
  const i = Math.min(PRICE_RAMP.findIndex(([p]) => p >= at), PRICE_RAMP.length - 1) || 1;
  const [[p0, c0], [p1, c1]] = [PRICE_RAMP[i - 1], PRICE_RAMP[i]];
  const a = rgb(c0);
  const b = rgb(c1);
  return `rgb(${a.map((v, k) => Math.round(v + ((b[k] - v) * (at - p0)) / (p1 - p0))).join(",")})`;
}
