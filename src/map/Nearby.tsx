import { LegalLinks } from "../app/LegalLinks";
import { useEffect, useState, useRef } from "react";
import {
  GraduationCap,
  LibraryBig,
  Coffee,
  Utensils,
  Hospital,
  Pill,
  Trees,
  ShoppingBag,
  TramFront,
  Banknote,
  MapPin,
  Milestone,
  Star,
  Search,
  X,
  Radar,
  ChevronDown,
} from "lucide-react";
import type { Point } from "./config";
import type { Place } from "./navigation";
import { request } from "./Navigation";
import { locate } from "./location";
import { categories, radii, type Category, type NearbyPlace } from "./nearbyOptions";
import "./nearby.css";

const icons = {
  Colleges: GraduationCap,
  Libraries: LibraryBig,
  Cafés: Coffee,
  Restaurants: Utensils,
  Hospitals: Hospital,
  Pharmacies: Pill,
  Parks: Trees,
  Shops: ShoppingBag,
  Transit: TramFront,
  ATMs: Banknote,
};
const distance = (m: number) => (m < 1000 ? m + " m" : Number((m / 1000).toFixed(1)) + " km");
type Source = "center" | "pin" | "device";
export default function Nearby({
  center,
  pin,
  close,
  open,
}: {
  center: Point;
  pin: Place | null;
  close: () => void;
  open: (place: Place, action: "map" | "directions" | "save") => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const [source, sourceChange] = useState<Source>("center");
  const [category, select] = useState<Category>("Colleges");
  const [radius, resize] = useState(1000);
  const [expanded, expand] = useState(true);
  const [results, show] = useState<NearbyPlace[] | null>(null);
  const [busy, wait] = useState("");
  const [error, report] = useState("");
  const [accuracy, measure] = useState<number | null>(null);
  const Icon = icons[category];
  useEffect(() => {
    const el = panel.current!;
    el.showModal();
    const hide = () => {
      if (document.hidden) {
        active.current?.abort();
        el.close();
        close();
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      active.current?.abort();
      el.close();
    };
  }, [close]);
  function reset() {
    active.current?.abort();
    show(null);
    report("");
    wait("");
    measure(null);
  }
  function exit() {
    active.current?.abort();
    panel.current?.close();
    close();
  }
  async function search() {
    reset();
    expand(false);
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    try {
      let point = source === "pin" ? pin!.point : center;
      if (source === "device") {
        wait("Finding your location…");
        const { coords, timestamp } = await locate();
        if (signal.aborted || document.hidden) return;
        point = [coords.longitude, coords.latitude];
        if (
          ![...point, timestamp, coords.accuracy].every(Number.isFinite) ||
          Math.abs(point[0]) > 180 ||
          Math.abs(point[1]) > 85.051129 ||
          Math.abs(Date.now() - timestamp) > 15000 ||
          coords.accuracy <= 0 ||
          coords.accuracy > radius
        )
          throw new Error("Location is stale or too imprecise. Try the map center instead.");
        measure(Math.ceil(coords.accuracy));
      }
      if (signal.aborted || document.hidden) return;
      wait("Searching nearby…");
      const data = await request<{ results: NearbyPlace[] }>(
        { action: "nearby", center: point, radius, category },
        signal,
      );
      if (!signal.aborted) show(data.results);
    } catch (e) {
      if (!signal.aborted) report(e instanceof Error ? e.message : "Nearby places unavailable.");
    } finally {
      if (!signal.aborted) wait("");
    }
  }
  return (
    <dialog
      className="near-panel"
      ref={panel}
      aria-labelledby="near-heading"
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
    >
      <header>
        <Radar size={24} />
        <h2 id="near-heading">Nearby places</h2>
        <button aria-label="Close nearby places" onClick={exit}>
          <X size={20} />
        </button>
      </header>
      <div className="near-body">
        <div className="near-controls">
          <label>
            Search around
            <select
              value={source}
              onChange={(e) => {
                reset();
                sourceChange(e.target.value as Source);
              }}
            >
              <option value="center">Map center</option>
              <option value="pin" disabled={!pin}>
                Selected pin
              </option>
              <option value="device">Current location</option>
            </select>
          </label>
          <label>
            Radius
            <select
              value={radius}
              onChange={(e) => {
                reset();
                resize(Number(e.target.value));
              }}
            >
              {radii.map((r) => (
                <option key={r} value={r}>
                  {distance(r)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="near-origin" id="nearby-sharing">
          {source === "device" ? (
            "Send a one-time device location, category and radius to Geoapify. Choose map center to skip GPS."
          ) : (
            <>
              Send {source === "pin" ? pin?.name : center[1].toFixed(5) + ", " + center[0].toFixed(5)}{" "}
              coordinates, category and radius to Geoapify on search.
            </>
          )}
        </p>
        <LegalLinks />
        {expanded ? (
          <div className="near-grid" role="group" aria-label="Category">
            {categories.map((c) => {
              const Symbol = icons[c];
              return (
                <button
                  key={c}
                  aria-pressed={c === category}
                  onClick={() => {
                    reset();
                    select(c);
                  }}
                >
                  <Symbol size={20} />
                  {c}
                </button>
              );
            })}
          </div>
        ) : (
          <button
            className="near-change"
            aria-expanded={false}
            onClick={() => {
              reset();
              expand(true);
            }}
          >
            <Icon size={19} />
            {category}
            <ChevronDown size={18} />
          </button>
        )}
        {busy ? (
          <button
            className="near-submit"
            onClick={() => {
              reset();
              report("Search cancelled.");
            }}
          >
            Cancel search
          </button>
        ) : (
          <button className="near-submit accent" aria-describedby="nearby-sharing" onClick={search}>
            <Search size={17} />
            {source === "device" ? "Use location and search" : "Search nearby"}
          </button>
        )}
        <div role="status" className="near-status">
          {busy ||
            error ||
            (results &&
              (results.length
                ? results.length +
                  " " +
                  (results.length === 1 ? "place" : "places") +
                  " · Straight-line distance" +
                  (accuracy ? " · GPS ±" + accuracy + " m" : "")
                : "No named places found. Try a wider radius or another category."))}
        </div>
        {results && results.length > 0 && (
          <ol>
            {results.map((place, i) => (
              <li key={i}>
                <button
                  className="near-place"
                  aria-label={"Show " + place.name + " on map"}
                  onClick={() => {
                    exit();
                    open(place, "map");
                  }}
                >
                  <MapPin size={19} />
                  <span>
                    <strong>{place.name}</strong>
                    <small>{place.address || "Address unavailable"}</small>
                  </span>
                  <b>{distance(place.distance)}</b>
                </button>
                <div className="near-actions">
                  <button
                    aria-label={"Directions to " + place.name}
                    onClick={() => {
                      exit();
                      open(place, "directions");
                    }}
                  >
                    <Milestone size={16} />
                    Directions
                  </button>
                  <button
                    aria-label={"Save " + place.name + " to Favorites"}
                    onClick={() => {
                      exit();
                      open(place, "save");
                    }}
                  >
                    <Star size={16} />
                    Save
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </dialog>
  );
}
