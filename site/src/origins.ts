/** The one place where origins get their colour, name and order. */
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

export const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
