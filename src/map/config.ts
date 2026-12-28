export type Point = [longitude: number, latitude: number];
export type Basemap = Record<"standard" | "dark", string>;

export function coordinates(input: string): Point | null {
  if (!/^[+-]?\d{1,3}(?:\.\d+)?\s*,\s*[+-]?\d{1,3}(?:\.\d+)?$/.test(input.trim())) return null;
  const [lat, lng] = input.split(",").map(Number);
  return Math.abs(lat) <= 85.051129 && Math.abs(lng) <= 180 ? [lng, lat] : null;
}

export function styleUrl(value: string | undefined, fallback: "liberty"|"dark") {
  const allowed = fallback==="dark" ? ["dark","fiord"] : ["liberty","bright","positron"];
  const base = "https://tiles.openfreemap.org/styles/";
  return allowed.some(name=>value===base+name) && value ? value : base+fallback;
}

export const styles: Basemap = {
  standard: styleUrl(process.env.NEXT_PUBLIC_MAP_STYLE_URL, "liberty"),
  dark: styleUrl(process.env.NEXT_PUBLIC_DARK_MAP_STYLE_URL, "dark"),
};
export const initial: Point = coordinates(process.env.NEXT_PUBLIC_INITIAL_CENTER || "") ?? [73.8567,18.5204];
export const appName = process.env.NEXT_PUBLIC_APP_NAME?.trim() || "SkillMap";

// Keep the WebGL drawing buffer and off-screen tile retention bounded on
// integrated GPUs and high-DPI phone displays. One canvas remains mounted.
export function renderPixelRatio(deviceRatio: number) {
  return Number.isFinite(deviceRatio) && deviceRatio > 0
    ? Math.min(deviceRatio, 1.5)
    : 1;
}
export const tileCacheZoomLevels = 2;
