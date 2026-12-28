import type { Place } from "./navigation";

export const categories = [
  "Colleges",
  "Libraries",
  "Cafés",
  "Restaurants",
  "Hospitals",
  "Pharmacies",
  "Parks",
  "Shops",
  "Transit",
  "ATMs",
] as const;
export type Category = (typeof categories)[number];
export const radii = [500, 1000, 2000, 5000] as const;
export type NearbyPlace = Place & { distance: number };
