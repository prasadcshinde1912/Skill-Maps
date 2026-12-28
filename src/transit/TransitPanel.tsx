import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { createMap } from "../map/engine";
import type { Point } from "../map/config";
import type { Route } from "../map/navigation";
import { request } from "../map/Navigation";
import { day, planTransit, ranked, walking, type Journey } from "./planner";
import { contains, money, regionTime, type TransitProvider, type SmartMode } from "./provider";
import { readSchedule } from "./registry";
const names = { bus: "Bus", metro: "Metro", ferry: "Ferry", train: "Train", tram: "Tram" };
const minutes = (s: number) => (s < 60 ? "<1 min" : Math.round(s / 60) + " min");
const pretty = (m: number) => (m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(1) + " km");
const clock = (t: number, when: number) =>
  new Date(t * 1000).toISOString().slice(11, 16) +
  (Math.floor(t / day) > Math.floor(when / day) ? " +1 day" : "");
const days = (mask: string) =>
  mask.startsWith("#")
    ? "Date-specific service"
    : mask === "1111111"
      ? "Daily"
      : mask === "0111110"
        ? "Mon–Fri"
        : mask === "1000000"
          ? "Sun"
          : "Sat";
function details(region: TransitProvider, j: Journey, when: number, road?: Route) {
  if (j.mode === "auto")
    return (
      <div>
        <b>Drive route proxy · {pretty(road!.distance)}</b>
        <small>{region.taxi?.terms(when)} Road access may differ. No guaranteed quote.</small>
      </div>
    );
  const feed = j.feed!;
  return (
    <div>
      {j.legs.map((leg, i) => {
        const p = leg.pattern;
        const stops = p.stops.slice(leg.board, leg.exit + 1).map((id) => feed.stations[id][0]);
        return (
          <div key={i} className="ride">
            <small>
              {leg.walk >= 1 && (
                <>
                  Walk ~{pretty(leg.walk)} ({minutes(walking(leg.walk))}) ·{" "}
                </>
              )}
              {i ? "Change at " : "Board at "}
              {stops[0]}
              {i > 0 && <> · {minutes(leg.depart.time - j.legs[i - 1].arrival)} to change</>}
            </small>
            <b>
              {clock(leg.depart.time, when)} → {clock(leg.arrival, when)} · {p.line}
            </b>
            <small>
              Towards {feed.stations[p.stops.at(-1)!][0]} · {days(leg.depart.days)}
              {leg.depart.gap ? " · ~every " + minutes(leg.depart.gap) : ""}
            </small>
            <details>
              <summary>
                {stops.length} stops{leg.length ? " · " + pretty(leg.length) : ""} · Get off at {stops.at(-1)}
              </summary>
              <ol>
                {stops.map((name, index) => (
                  <li key={index}>{name}</li>
                ))}
              </ol>
            </details>
          </div>
        );
      })}
      <small>
        {j.finish >= 1 && (
          <>
            Walk ~{pretty(j.finish)} ({minutes(walking(j.finish))}) to destination ·{" "}
          </>
        )}
        Arrive ~{clock(when + j.seconds, when)}
      </small>
      <small>
        Map connects stops schematically. Walks are straight-line estimates at 1.2 m/s. Check safe paths,
        connections and service locally.
      </small>
    </div>
  );
}

type Options = { items: Journey[]; notes: string[]; road?: Route };
export default function TransitPanel({
  region,
  mode,
  from,
  to,
  engine,
  drive,
  onRoad,
  initialDate,
  onDate,
}: {
  region: TransitProvider;
  mode: SmartMode;
  from: Point;
  to: Point;
  engine: RefObject<ReturnType<typeof createMap> | null>;
  drive?: Route;
  onRoad: (route: Route) => void;
  initialDate: string;
  onDate: (date: string) => void;
}) {
  const [date, setDate] = useState(() => initialDate || regionTime(region));
  const [departure, setDeparture] = useState(date);
  const [options, display] = useState<Options | null>(null);
  const [cheap, sort] = useState(false);
  const [selected, pick] = useState(0);
  const [revision, retry] = useState(0);
  const when = Date.parse(departure + "Z") / 1000;
  const cached = useRef(drive);
  const [compact, collapse] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function compute() {
      const items: Journey[] = [],
        notes: string[] = [];
      for (const source of region.schedules) {
        const network = source.mode;
        if (mode !== network && mode !== "compare") continue;
        const label = names[network];
        if (source.distribution !== "public") {
          notes.push(label + " schedule unavailable pending redistribution review.");
          continue;
        }
        try {
          const feed = await readSchedule(region, source, signal);
          if (signal.aborted) return;
          const { journeys, expired } = planTransit(region, feed, from, to, when);
          if (expired) notes.push(label + " schedule unavailable for this date.");
          else if (!journeys.length)
            notes.push("No " + label.toLowerCase() + " journey within the walking limits in 24 hours.");
          else items.push(...journeys);
        } catch {
          if (!signal.aborted) notes.push(label + " schedule unavailable.");
        }
      }
      if (signal.aborted) return;
      let road = cached.current;
      const taxi = region.taxi;
      if (taxi && (mode === "auto" || mode === "compare")) {
        if (!contains(taxi.bounds, from) || !contains(taxi.bounds, to))
          notes.push(taxi.label + " fare unavailable outside the tariff area.");
        else
          try {
            road ??= await request<Route>({ action: "route", mode: "drive", from, to }, signal);
            if (signal.aborted) return;
            if (!cached.current) {
              cached.current = road;
              onRoad(road);
            }
            items.push({
              mode: "auto",
              legs: [],
              seconds: road.time,
              finish: 0,
              fare: taxi.estimate(road.distance, when),
            });
          } catch (e) {
            if (!signal.aborted) notes.push(taxi.label + " unavailable. " + (e as Error).message);
          }
      }
      if (!signal.aborted) display({ items, notes, road });
    }
    const timer = setTimeout(compute, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [region, mode, when, from, to, revision, onRoad]);
  const list = useMemo(() => ranked(options?.items ?? [], cheap), [options, cheap]);
  const shown = list.filter((j, i) => i < 6 || list.findIndex((x) => x.mode === j.mode) === i);
  const journey = shown[selected];
  useEffect(() => {
    if (!journey) return;
    const path = journey.legs.flatMap((l) =>
      l.pattern.stops.slice(l.board, l.exit + 1).map((id) => journey.feed!.stations[id][1]),
    );
    const geometry =
      journey.mode === "auto"
        ? options!.road!.geometry
        : { type: "MultiLineString" as const, coordinates: [[from, ...path, to]] };
    engine.current?.route({ geometry });
    const current = engine.current;
    return () => current?.route(null);
  }, [engine, journey, options, from, to, compact]);
  if (compact && journey)
    return (
      <section className="transit">
        <button className="map-toggle" onClick={() => collapse(false)}>
          Show trip · {minutes(journey.seconds)}
        </button>
      </section>
    );
  return (
    <section className="transit" aria-label="Smart Transit">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!Number.isFinite(Date.parse(date + "Z"))) {
            setStatus("Select a valid departure.");
            return;
          }
          setStatus("");
          onDate(date);
          display(null);
          pick(0);
          setDeparture(date);
          retry((n) => n + 1);
        }}
      >
        <label>
          Leave at · {region.timeZone}
          <input
            type="datetime-local"
            aria-label="Local departure"
            value={date}
            required
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <button className="accent">Plan</button>
      </form>
      <small>
        {region.schedules.some((s) => s.distribution === "public")
          ? (region.type === "community" ? "Community" : "Operator") +
            " timetable · Scheduled estimates only. No live arrivals."
          : "No public schedules or live arrivals here."}
      </small>
      {region.taxi && (mode === "auto" || mode === "compare") && (
        <small>{region.taxi?.label} uses Geoapify driving directions for your two points.</small>
      )}
      {status && <small role="alert">{status}</small>}
      {!options ? (
        <small role="status">Checking routes…</small>
      ) : (
        <>
          {options.notes.map((note) => (
            <small role="status" key={note}>
              {note}
            </small>
          ))}
          {list.length > 0 && (
            <>
              <div className="sort-trips">
                {[false, true].map((value) => (
                  <button
                    key={String(value)}
                    aria-pressed={cheap === value}
                    onClick={() => {
                      sort(value);
                      pick(0);
                    }}
                  >
                    {value ? "Cheapest" : "Fastest"}
                  </button>
                ))}
              </div>
              <small>
                {cheap ? "Known fares first" : "Total time including walks and waits"} ·{" "}
                {departure.replace("T", " ")} {region.timeZone}
              </small>
              {shown.map((j, i) => (
                <article key={i}>
                  <button className="journey" aria-expanded={i === selected} onClick={() => pick(i)}>
                    <span>
                      {j.mode === "auto"
                        ? region.taxi?.label
                        : (j.mode === "metro" ? "" : names[j.mode] + " ") +
                          j.legs.map((l) => l.pattern.line).join(" → ")}
                      <small>
                        {minutes(j.seconds)}
                        {j.legs.length
                          ? " · " +
                            (j.legs.length === 1 ? "Direct" : "1 transfer") +
                            " · ~" +
                            clock(j.legs[0].depart.time, when)
                          : ""}
                      </small>
                    </span>
                    <b>{money(region, j.fare)}</b>
                  </button>
                  {i === selected && (
                    <>
                      {details(region, j, when, options.road)}
                      <button className="map-toggle" onClick={() => collapse(true)}>
                        View on map
                      </button>
                    </>
                  )}
                </article>
              ))}
            </>
          )}
        </>
      )}
      <details className="sources">
        <summary>Coverage, estimates &amp; credits</summary>
        <small>
          {region.coverage}{" "}
          {region.schedules.some((s) => s.distribution === "public") && "Direct or one change within a mode."}
        </small>
        {region.schedules
          .filter((s) => s.distribution === "public")
          .map((s) => (
            <small key={s.file}>
              {names[s.mode]} · {s.start} – {s.end} · {region.walkRadius(s.mode)} m walk limit · {s.license}
            </small>
          ))}
        <a href="/transit/NOTICE.txt" target="_blank" rel="noreferrer">
          Sources &amp; downloads
        </a>
      </details>
      <small>
        <a href={region.creditUrl} target="_blank" rel="noreferrer">
          {region.credit}
        </a>
      </small>
    </section>
  );
}
