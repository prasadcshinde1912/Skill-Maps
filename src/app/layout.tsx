import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import { appName } from "../map/config";
import type { ReactNode } from "react";

export const metadata = { title: appName, description: "Explore the world in 2D with open map data." };
export const viewport = { viewportFit: "cover", themeColor: "#154bda" };

export default function Layout({children}: {children: ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
