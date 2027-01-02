import { LegalLinks } from "../app/LegalLinks";
import { BrandMark } from "../brand/Mark";
import dynamic from "next/dynamic";
import type { SmartMode } from "../transit/provider";
import { regionFor } from "../transit/registry";
import "../transit/transit.css";
import { digipinInput } from "./digipin";
import { suggestionsAllowed } from "./suggestionPreference";
import { useState, useEffect, useRef, useImperativeHandle, type Ref, type RefObject } from "react";
import {
  ArrowDownUp,
  Star,
  Bike,
  Bus,
  Train,
  TramFront,
  Ship,
  TrainFront,
  CarTaxiFront,
  ArrowLeftRight,
  Car,
  Footprints,
  MapPin,
  Milestone,
  Search,
  X,
} from "lucide-react";
import { gsap } from "gsap";
import { localPlaces, mergePlaces, osmLink, sameSuggestion, type Suggestion } from "../places/local";
import { coordinates, appName, initial, type Point } from "./config";
import type { Candidate } from "../comfort/quality";
import type { Place, Route, Mode, Optimization } from "./navigation";
import type { Favorite } from "../saved/Drawer";
import type { createMap } from "./engine";

function accuracy(place: Suggestion) {
  if (place.osm) {
    if (place.broader) return "Broader area only · OpenStreetMap";
    return "Approximate " + (place.kind === "area" ? "locality" : place.kind) + " · OpenStreetMap";
  }
  switch (place.precision) {
    case "address":
      return "Exact address";
    case "area":
      return "Approximate locality";
    case "nearby":
      return "Approximate landmark";
    default:
      return place.approximate ? "Approximate match" : "";
  }
}
const Comfort = dynamic(() => import("../comfort/Comfort"), { ssr: false });
const TransitPanel = dynamic(() => import("../transit/TransitPanel"), {
  ssr: false,
  loading: () => <p>Opening transit planner…</p>,
});
const services = [
  ["bus", "Bus", Bus],
  ["metro", "Metro", TrainFront],
  ["train", "Train", Train],
  ["tram", "Tram", TramFront],
  ["ferry", "Ferry", Ship],
  ["auto", "Auto Rickshaw", CarTaxiFront],
  ["compare", "Compare", ArrowLeftRight],
] as const;
const modes = [
  ["drive", "Drive", Car],
  ["walk", "Walk", Footprints],
  ["bicycle", "Cycle", Bike],
] as const;
const format = ([x, y]: Point) => y.toFixed(5) + ", " + x.toFixed(5);
function summary({ time, distance }: Route) {
  const minutes = Math.round(time / 60);
  const hours = Math.floor(minutes / 60);
  const duration =
    minutes < 1
      ? "<1 min"
      : hours === 0
        ? minutes + " min"
        : hours + " hr" + (minutes % 60 ? " " + (minutes % 60) + " min" : "");
  return (
    duration + " · " + (distance < 1000 ? Math.round(distance) + " m" : (distance / 1000).toFixed(1) + " km")
  );
}
export async function request<T>(body: object, signal: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/navigation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
      credentials: "omit",
    });
  } catch {
    throw new Error("Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!data) throw new Error("Service unavailable. Try again later.");
  if (!response.ok) {
    if (response.status === 400) throw new Error("Check the address, PIN code or coordinates.");
    if (data.error === "unconfigured")
      throw new Error("Geoapify isn’t configured. You can still use coordinates or a DIGIPIN.");
    if (response.status === 429) throw new Error("Request limit reached. Try again later.");
    if (response.status === 503) throw new Error("Search or directions are temporarily unavailable. Wait a few seconds and try again.");
    if (data.error === "missing") throw new Error("No route found. Try another mode.");
    throw new Error("Service unavailable. Try again later.");
  }
  return data;
}
type Field = "from" | "to";
export type Controls = {
  destination: Place | null;
  openPlace: (place: Place, direct: boolean, fillStop?: boolean) => void;
  updateSaved: (id: string, place?: Favorite) => void;
  stopLabel: string;
  pick: (point: Point) => void;
  reset: () => void;
  cancelSearch: () => void;
};
export default function Navigation({
  ref,
  engine,
  clear,
  home,
  save,
  navigate,
  suggestionsEnabled,
  openPrivacy,
}: {
  ref: Ref<Controls>;
  engine: RefObject<ReturnType<typeof createMap> | null>;
  clear: () => void;
  home: () => void;
  save: (place: Place) => void;
  navigate: (destination: Place, mode: Mode, optimization?: Optimization) => void;
  suggestionsEnabled: boolean;
  openPrivacy: () => void;
}) {
  const [showNotice, setShowNotice] = useState(true);
  const [planning, plan] = useState(false);
  const [from, start] = useState<Place | null>(null);
  const [to, end] = useState<Place | null>(null);
  const [mode, travel] = useState<Mode>("drive");
  const [smart, service] = useState<SmartMode | null>(null);
  const [travelDate, changeDate] = useState("");
  const [drive, remember] = useState<Route | undefined>(undefined);
  const [field, focus] = useState<Field>("to");
  const [text, type] = useState("");
  const [review, inspect] = useState<Suggestion | null>(null);
  const [results, list] = useState<Suggestion[]>([]);
  const keyboardChoice = useRef<Suggestion | null>(null);
  const [active, highlight] = useState(-1);
  const [feedback, say] = useState("");
  const [base, setRoute] = useState<Route | null>(null);
  const [choice, selectRoute] = useState<Candidate | null>(null);
  const [compact, setCompact] = useState(false);
  const route = choice?.route ?? base;
  const [failure, fail] = useState("");
  const [retry, again] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const frame = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const inputs = useRef<Record<Field, HTMLInputElement | null>>({ from: null, to: null });
  const region = regionFor(from?.point, to?.point);
  const available = services.filter(
    ([id]) =>
      !region ||
      id === "compare" ||
      (id === "auto" ? !!region.taxi : region.schedules.some((s) => s.mode === id)),
  );
  const selected = field === "to" ? to : from;
  function cancel() {
    if (review) {
      if (field === "from") engine.current?.origin(null);
      else engine.current?.pin(null);
      inspect(null);
    }
    clearTimeout(timer.current);
    pending.current?.abort();
    keyboardChoice.current = null;
    list([]);
    highlight(-1);
    say("");
  }
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(timer.current);
      pending.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!panel.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tween = gsap.fromTo(
      panel.current,
      { opacity: 0, y: -6 },
      { opacity: 1, y: 0, duration: 0.2, ease: "power2.out", clearProps: "opacity,transform" },
    );
    return () => {
      tween.kill();
    };
  }, [planning, to, route, results.length]);
  const originPoint = from?.point;
  const destinationPoint = to?.point;
  useEffect(() => {
    if (smart || !planning || !originPoint || !destinationPoint) return;
    if (String(originPoint) === String(destinationPoint)) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const delay = setTimeout(() => {
      request<Route>({ action: "route", mode, from: originPoint, to: destinationPoint }, signal)
        .then((data) => {
          if (!signal.aborted) setRoute(data);
        })
        .catch((error) => {
          if (!signal.aborted) fail(error.message);
        });
    }, 250);
    return () => {
      clearTimeout(delay);
      controller.abort();
    };
  }, [smart, planning, originPoint, destinationPoint, mode, retry]);
  useEffect(() => {
    engine.current?.route(route);
  }, [engine, route, compact]);
  function invalidate() {
    remember(undefined);
    selectRoute(null);
    setCompact(false);
    setRoute(null);
    fail("");
  }
  function reset() {
    cancelAnimationFrame(frame.current);
    cancel();
    invalidate();
    service(null);
    changeDate("");
    plan(false);
    start(null);
    end(null);
    type("");
    focus("to");
    engine.current?.origin(null);
    engine.current?.pin(null);
  }
  function choose(place: Place, fly = true) {
    cancel();
    clear();
    invalidate();
    type("");
    inputs.current[field]?.blur();
    const origin = planning && field === "from";
    if (origin) {
      start(place);
      engine.current?.origin(place.point);
      if (!to) focus("to");
    } else {
      end(place);
      engine.current?.pin(place.point, false);
      if (planning && !from) focus("from");
    }
    if (fly && (!planning || !(origin ? to : from)))
      engine.current?.map.flyTo({ center: place.point, zoom: 15, duration: 850 });
  }
  function preview(place: Place, fly = true) {
    const area = place.precision === "area" || place.precision === "nearby";
    cancel();
    clear();
    inputs.current[field]?.blur();
    inspect(place);
    if (!area) {
      if (field === "from") engine.current?.origin(place.point);
      else engine.current?.pin(place.point);
    }
    if (fly) engine.current?.map.flyTo({ center: place.point, zoom: area ? 14 : 18, duration: 800 });
  }
  function selectResult(place: Place) {
    if (place.approximate || (place.precision && place.precision !== "address")) preview(place);
    else choose(place);
  }
  function pick(point: Point, fly = false) {
    const place = { name: "Selected point", address: format(point), point };
    if (review && !fly) preview(place, false);
    else choose(place, fly);
  }
  useImperativeHandle(ref, () => ({
    pick,
    reset,
    cancelSearch: cancel,
    stopLabel: planning ? (field === "from" ? "Use as start" : "Use as destination") : "Directions",
    updateSaved(id, place) {
      if (!id && place) {
        end(place);
        return;
      }
      for (const [stop, update] of [
        [from, start],
        [to, end],
      ] as const) {
        if (stop && "id" in stop && stop.id === id) {
          if (!place) {
            reset();
            return;
          }
          update({ ...place, point: stop.point });
        }
      }
    },
    destination: to,
    openPlace(place, direct, fillStop = false) {
      if (fillStop && direct && planning) {
        choose(place);
        return;
      }
      reset();
      clear();
      end(place);
      engine.current?.pin(place.point, true);
      if (direct) directions();
    },
  }));
  async function search(value: string, submit = false) {
    cancel();
    const query = value.trim();
    const point = coordinates(query);
    if (point) {
      if (submit) pick(point, true);
      return;
    }
    if (/^[+\d.,\s-]+$/.test(query) && query.includes(",")) {
      if (submit) say("Enter latitude, longitude within map bounds.");
      return;
    }
    const grid = digipinInput(query);
    if (grid) {
      if (grid.point) {
        const pin: Place = {
          name: "DIGIPIN " + grid.code,
          address: "Grid center · " + format(grid.point),
          point: grid.point,
          precision: "digipin",
        };
        if (submit) preview(pin);
        else list([pin]);
      } else say("Invalid DIGIPIN. Use 10 symbols from 2–9 or C, F, J, K, L, M, P, T.");
      return;
    }
    if (query.length < 3) {
      if (submit) say("Enter at least 3 characters.");
      return;
    }
    // Local coordinate/DIGIPIN handling above remains available. Partial text
    // remains local if the visitor has disabled automatic suggestions.
    if (!submit && !suggestionsAllowed()) {
      say("Automatic suggestions are off. Press Enter to search.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    say("Searching…");
    // Sample the viewport once. Neither branch sends the viewport or requests GPS.
    const center: Point = engine.current?.map.getCenter().wrap().toArray() ?? initial;
    let local: Awaited<ReturnType<typeof localPlaces>> = [];
    let remote: Place[] = [];
    let localError = "", remoteError = "";
    let waiting = 2;
    function publish() {
      if (controller.signal.aborted) return;
      waiting--;
      const matches = mergePlaces(query, center, local, remote);
      // A late response must not change what Enter selects.
      const chosen = keyboardChoice.current;
      if (chosen) {
        const index = matches.findIndex(p => sameSuggestion(p, chosen));
        if (index >= 0) {
          matches[index] = chosen;
          highlight(index);
        }
        else {
          matches.splice(5);
          matches.push(chosen);
          highlight(matches.length - 1);
        }
      }
      list(matches);
      if (waiting) say("Searching…");
      else if (remoteError || localError) say([remoteError, localError].filter(Boolean).join(" "));
      else if (!matches.length) say(
        "No matching place found. Try a more specific name, street or city. " +
          (submit ? "Tap the map to drop a pin." : "Press Enter to search or tap the map to drop a pin."),
      );
      else if (matches.every(p => p.broader)) say("No exact match. Choose the broader area and drop your own pin.");
      else say(matches.every(p => p.approximate || p.precision === "area" || p.precision === "nearby")
        ? "Only approximate matches found. Review the map pin before using it." : "");
    }
    const regional = localPlaces(query, center, !submit, controller.signal)
      .then(results => { local = results; })
      .catch(() => { localError = "Local index unavailable."; })
      .finally(publish);
    const worldwide = request<{ results: Place[] }>(
      { action: submit ? "search" : "autocomplete", text: query }, controller.signal,
    ).then(data => {
      if (!Array.isArray(data.results) || data.results.length > 6 || data.results.some(place =>
        typeof place?.name !== "string" || typeof place.address !== "string" ||
        !Array.isArray(place.point) || place.point.length !== 2 || !place.point.every(Number.isFinite) ||
        Math.abs(place.point[0]) > 180 || Math.abs(place.point[1]) > 85.051129
      )) throw new Error("Service unavailable. Try again later.");
      remote = data.results;
    }).catch((error: Error) => { remoteError = error.message; }).finally(publish);
    await Promise.all([regional, worldwide]);
  }
  function edit(id: Field, value: string, composing = false) {
    cancel();
    focus(id);
    type(value);
    invalidate();
    if (id === "from") {
      start(null);
      engine.current?.origin(null);
    } else {
      end(null);
      engine.current?.pin(null);
    }
    if (!composing && value.trim().length >= 3) timer.current = setTimeout(() => search(value), 450);
  }
  function input(id: Field) {
    const place = id === "from" ? from : to;
    const label = planning
      ? id === "from"
        ? "Starting point"
        : "Destination"
      : "Search places, addresses, coordinates or DIGIPIN";
    const open = field === id && results.length > 0;
    return (
      <div className={"entry " + (planning && id === field ? "current" : "")}>
        {planning && <i className={id} />}
        <input
          ref={(el) => {
            inputs.current[id] = el;
          }}
          aria-label={label}
          aria-describedby="search-disclosure"
          enterKeyHint="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? "places" : undefined}
          aria-activedescendant={open && active >= 0 ? "place-" + active : undefined}
          value={
            place ? (place.name === "Selected point" ? place.address : place.name) : field === id ? text : ""
          }
          title={place?.address}
          autoComplete="off"
          maxLength={160}
          placeholder={planning ? label : "Place, address or DIGIPIN"}
          onFocus={(e) => {
            if (field !== id) {
              cancel();
              type("");
              focus(id);
            }
            e.target.select();
          }}
          onCompositionStart={cancel}
          onCompositionEnd={(e) => edit(id, e.currentTarget.value)}
          onChange={(e) => edit(id, e.target.value, (e.nativeEvent as InputEvent).isComposing)}
          onPaste={(e) => {
            // A single-line input otherwise joins adjacent address lines.
            const pasted = e.clipboardData.getData("text/plain");
            const input = e.currentTarget;
            const value = input.value.slice(0, input.selectionStart ?? 0) +
              pasted.replace(/[\r\n\t]+/g, " ") +
              input.value.slice(input.selectionEnd ?? input.value.length);
            if (value.length <= input.maxLength && !/[\r\n\t]/.test(pasted)) return;
            e.preventDefault();
            if (value.length > input.maxLength) {
              cancel();
              say("Shorten the address to 160 characters.");
              return;
            }
            edit(id, value);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              cancel();
              e.currentTarget.blur();
            }
            if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              const index =
                e.key === "ArrowDown"
                  ? (active + 1) % results.length
                  : active <= 0
                    ? results.length - 1
                    : active - 1;
              keyboardChoice.current = results[index];
              highlight(index);
              document.getElementById("place-" + index)?.scrollIntoView({ block: "nearest" });
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (open && active >= 0) selectResult(results[active]);
              else if (!place) void search(text, true);
            }
          }}
        />
        {(place || (field === id && text)) && (
          <button
            aria-label={"Clear " + label}
            onClick={() => {
              edit(id, "");
              inputs.current[id]?.focus();
            }}
          >
            <X size={18} />
          </button>
        )}
      </div>
    );
  }
  function directions() {
    cancel();
    type("");
    plan(true);
    focus("from");
    frame.current = requestAnimationFrame(() => inputs.current.from?.focus());
  }
  const suggestions = results.length > 0 || feedback || !!review;
  const needsPin = review?.precision === "area" || review?.precision === "nearby";
  return (
    <>
      <span className="sr-only" id="search-disclosure">
        Local results use the map center on this device. Geoapify receives submitted place searches and stop coordinates for road directions.
        {suggestionsEnabled ? " Automatic suggestions are enabled and send partial text." : " Automatic suggestions are off. Press Enter to search."}
      </span>
      <header className="surface bar flex items-center">
        <button
          className="brand flex items-center"
          aria-label={appName + " · Return to starting region"}
          onClick={() => {
            reset();
            home();
          }}
        >
          <BrandMark size={27} />
          <span>{appName}</span>
        </button>
        {planning ? (
          <>
            <div className="travel">
              {modes.map(([id, name, Icon]) => (
                <button
                  key={id}
                  aria-label={name}
                  title={name}
                  aria-pressed={!smart && mode === id}
                  onClick={() => {
                    if (smart || mode !== id) {
                      service(null);
                      invalidate();
                      travel(id);
                    }
                  }}
                >
                  <Icon size={20} />
                  {name}
                </button>
              ))}
            </div>
            <button
              className="tool"
              aria-label="Close directions"
              onClick={() => {
                reset();
                clear();
              }}
            >
              <X />
            </button>
          </>
        ) : (
          <>
            {input("to")}
            <button
              aria-label="Search"
              className="tool"
              onClick={() => {
                if (selected) engine.current?.map.flyTo({ center: selected.point, zoom: 15 });
                else {
                  inputs.current.to?.focus();
                  void search(text, true);
                }
              }}
            >
              <Search />
            </button>
            <button
              aria-label="Directions"
              title="Directions"
              className="go grid place-items-center"
              onClick={directions}
            >
              <Milestone />
            </button>
          </>
        )}
      </header>
      {showNotice && !planning && !to && !suggestions && (
        <aside className="surface provider-card" aria-label="Map data notice">
          <div>
            OpenFreeMap sees your IP and viewed area. {suggestionsEnabled
              ? "Automatic suggestions send partial searches to Geoapify as you type."
              : "Automatic suggestions are off. Press Enter to search with Geoapify."}
            <button className="privacy-inline" type="button" onClick={openPrivacy}>Privacy controls</button>
            <LegalLinks />
          </div>
          <button aria-label="Dismiss map notice" onClick={() => setShowNotice(false)}><X size={17}/></button>
        </aside>
      )}
      {(planning || to || suggestions) && (
        <div ref={panel} className="surface planner">
          {planning && (
            <div className="smart-tools">
              <div>
                <b>{region?.label ?? "Smart Transit"}</b>
                {region?.railway && (
                  <a target="_blank" rel="noreferrer" href={region.railway}>
                    Railway enquiry ↗
                  </a>
                )}
              </div>
              <div className="smart-modes">
                {available.map(([id, label, Icon]) => (
                  <button
                    key={id}
                    aria-label={id === "auto" ? (region?.taxi?.label ?? label) : label}
                    aria-pressed={smart === id}
                    onClick={() => {
                      if (smart === id) return;
                      if (!smart && mode === "drive" && base) remember(base);
                      setCompact(false);
                      selectRoute(null);
                      setRoute(null);
                      fail("");
                      service(id);
                    }}
                  >
                    <Icon size={17} />
                    {id === "auto" ? (region?.taxi?.label.split(" ")[0] ?? "Auto") : label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {planning && (
            <div className="stops">
              <div>
                {input("from")}
                {input("to")}
              </div>
              <button
                className="tool"
                aria-label="Swap locations"
                onClick={() => {
                  cancel();
                  invalidate();
                  type("");
                  start(to);
                  end(from);
                  engine.current?.origin(to?.point ?? null);
                  engine.current?.pin(from?.point ?? null);
                  focus(field === "from" ? "to" : "from");
                }}
              >
                <ArrowDownUp />
              </button>
            </div>
          )}
          {planning && (!from || !to) && !suggestions && (
            <div className="route-disclosure">
              Geoapify receives submitted searches and both stop coordinates for road routes.
              {suggestionsEnabled ? " Suggestions send partial text." : " Press Enter to search; suggestions are off."}
              <button className="privacy-inline" type="button" onClick={openPrivacy}>Privacy controls</button>
              <LegalLinks />
            </div>
          )}
          {results.length > 0 && (
            <ul role="listbox" id="places" aria-label="Places">
              {results.map((place, index) => (
                <li
                  role="option"
                  aria-selected={active === index}
                  id={"place-" + index}
                  key={index}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectResult(place)}
                >
                  <MapPin size={20} />
                  <div>
                    <strong>{place.name}</strong>
                    <small>
                      {accuracy(place) && <b>{accuracy(place)} · </b>}
                      {place.address}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div role="status">
            {results.length > 0 && (
              <span className="sr-only">
                {results.length} places found. Use arrow keys and Enter to select.
              </span>
            )}
            {feedback && <p>{feedback}</p>}
            {review && (
              <div className="place-info review">
                <div>
                  <strong>{review.name}</strong>
                  <small>
                    {accuracy(review) && <b>{accuracy(review)} · </b>}
                    {review.address}
                  </small>
                  {review.osm && <a className="privacy-inline" href={osmLink(review.osm)}
                    target="_blank" rel="noopener noreferrer">
                    View source or suggest a correction on OpenStreetMap ↗
                  </a>}
                  <small>
                    {needsPin
                      ? "Tap the map or select the map center to place your pin."
                      : "Check the pin or tap the map to adjust it."}
                  </small>
                </div>
                {!needsPin && (
                  <button className="accent" onClick={() => choose(review, false)}>
                    Use this pin
                  </button>
                )}
                <button
                  aria-label="Cancel pin review"
                  onClick={() => {
                    cancel();
                    inputs.current[field]?.focus();
                  }}
                >
                  <X size={18} />
                </button>
              </div>
            )}
            {!planning && to && (
              <div className="place-info">
                <div>
                  <strong>{to.name}</strong>
                  <small>
                    {accuracy(to) && <b>{accuracy(to)} · </b>}
                    {to.address}
                  </small>
                </div>
                <button
                  className="save-pin"
                  aria-label={"id" in to ? "View in Favorites" : "Save to Favorites"}
                  title={"id" in to ? "View in Favorites" : "Save to Favorites"}
                  onClick={() => save(to)}
                >
                  <Star size={19} fill={"id" in to ? "currentColor" : "none"} />
                </button>
                <button className="accent" onClick={directions}>
                  Directions
                </button>
                <button aria-label="Dismiss" onClick={reset}>
                  <X size={18} />
                </button>
              </div>
            )}
            {planning &&
              !suggestions &&
              !choice &&
              !(smart && from && to && String(from.point) !== String(to.point)) && (
                <p>
                  {!from || !to ? (
                    "Search or tap the map to set " + (field === "from" ? "your start." : "your destination.")
                  ) : String(from.point) === String(to.point) ? (
                    "Choose two different points."
                  ) : failure ? (
                    <>
                      {failure}{" "}
                      <button
                        onClick={() => {
                          fail("");
                          again(retry + 1);
                        }}
                      >
                        Retry
                      </button>
                    </>
                  ) : route ? (
                    <>
                      <strong>{summary(route)}</strong> ·{" "}
                      {mode === "drive" ? "Driving" : mode === "walk" ? "Walking" : "Cycling"} estimate
                    </>
                  ) : (
                    "Finding route…"
                  )}
                </p>
              )}
          </div>
          {planning &&
            smart &&
            from &&
            to &&
            !suggestions &&
            String(from.point) !== String(to.point) &&
            (!region ? (
              <p role="status">No registered transit coverage for these endpoints.</p>
            ) : !available.some(([id]) => id === smart) ? (
              <p role="status">This mode is unavailable here. Choose another mode.</p>
            ) : (
              <TransitPanel
                region={region}
                key={smart + ":" + from.point.join(",") + ":" + to.point.join(",")}
                mode={smart}
                from={from.point}
                to={to.point}
                engine={engine}
                drive={drive}
                onRoad={remember}
                initialDate={travelDate.startsWith(region.id + "|") ? travelDate.split("|")[1] : ""}
                onDate={(value) => changeDate(region.id + "|" + value)}
              />
            ))}
          {planning && !smart && base && from && to && !suggestions && (
            <Comfort
              key={mode + ":" + from.point.join(",") + ":" + to.point.join(",")}
              base={base}
              from={from.point}
              to={to.point}
              mode={mode}
              pick={selectRoute}
              compact={compact}
              setCompact={setCompact}
            />
          )}
          {planning && !smart && to && !suggestions && (
            <button className="begin-trip accent" onClick={() => navigate(to, mode, choice?.optimization)}>
              <Milestone size={18} /> Start navigation
            </button>
          )}
        </div>
      )}
    </>
  );
}
