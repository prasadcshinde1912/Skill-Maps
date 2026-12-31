import { LegalLinks } from "../app/LegalLinks";
import { useEffect, useRef, useState, useMemo, type RefObject } from "react";
import { ArrowLeft, ArrowUpRight, MapPinned, Milestone, Search, UsersRound, X } from "lucide-react";
import type { Point } from "../map/config";
import type { Place } from "../map/navigation";
import type { createMap } from "../map/engine";
import { metres } from "../map/guidance";
import { locate } from "../map/location";
import { radii } from "../map/nearbyOptions";
import { readJson } from "../security/body";
import type { Expert } from "./directory";
import "../map/nearby.css";
import "./panel.css";

const unavailable =
  "Nearby experts are unavailable. SkillSwaps has no connected public meeting directory yet.";
const distance = (m: number) =>
  m < 100
    ? "Under 100 m"
    : m < 1000
      ? "~" + Math.round(m / 100) * 100 + " m"
      : "~" + (m / 1000).toFixed(1) + " km";
type Props = {
  center: Point;
  pin: Place | null;
  engine: RefObject<ReturnType<typeof createMap> | null>;
  close: () => void;
  directions: (place: Place) => void;
};

async function call(signal: AbortSignal, body?: object) {
  const response = await fetch("/api/experts", {
    method: body ? "POST" : "GET",
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
  });
  if (!response.ok) throw response.status;
  return readJson(response.body, 131072, 9000);
}

export default function Panel({ center, pin, engine, close, directions }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [origin, connect] = useState("");
  const [status, report] = useState("Checking SkillSwaps…");
  const [skill, type] = useState("");
  const [source, choose] = useState("center");
  const [radius, resize] = useState(2000);
  const [busy, wait] = useState(false);
  const [results, show] = useState<Expert[]>([]);
  const [onMap, mapMode] = useState(false);
  const [venue, filter] = useState<string | null>(null);
  const [profile, inspect] = useState<Expert | null>(null);
  const venues = useMemo(
    () => Array.from(new Map(results.map((row) => [row.point.join(), row])).values()),
    [results],
  );

  useEffect(() => {
    const stop = new AbortController();
    const hide = () => {
      if (document.hidden) close();
    };
    document.addEventListener("visibilitychange", hide);
    void call(stop.signal)
      .then((data) => {
        if (stop.signal.aborted) return;
        const site = (data as { origin: unknown }).origin;
        if (site === null) {
          report(unavailable);
          return;
        }
        if (typeof site !== "string" || new URL(site).protocol !== "https:" || new URL(site).origin !== site)
          throw Error();
        connect(site);
        report("");
      })
      .catch(() => {
        if (!stop.signal.aborted) report("Directory unavailable. Reopen to retry.");
      });
    return () => {
      stop.abort();
      controller.current?.abort();
      document.removeEventListener("visibilitychange", hide);
    };
  }, [close]);
  useEffect(() => {
    const el = dialog.current!;
    if (!onMap) {
      el.showModal();
      return () => el.close();
    }
  }, [onMap]);
  useEffect(() => {
    if (!onMap || !engine.current) return;
    const points = venues;
    const remove = engine.current.meetingPoints(points, (i) => {
      const key = points[i].point.join();
      if (results.filter((row) => row.point.join() === key).length === 1) inspect(points[i]);
      else filter(key);
      mapMode(false);
    });
    const back = (e: KeyboardEvent) => {
      if (e.key === "Escape") mapMode(false);
    };
    window.addEventListener("keydown", back);
    return () => {
      remove();
      window.removeEventListener("keydown", back);
    };
  }, [onMap, engine, results, venues]);
  useEffect(() => {
    if (!onMap) {
      dialog.current?.scrollTo(0, 0);
      if (profile || venue) dialog.current?.querySelector<HTMLButtonElement>(".expert-back")?.focus();
      else dialog.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    }
  }, [profile, venue, onMap]);
  function reset() {
    controller.current?.abort();
    wait(false);
    show([]);
    filter(null);
    inspect(null);
    if (origin) report("");
  }
  async function search() {
    if (!origin || !skill.trim() || busy) return;
    reset();
    const current = new AbortController();
    controller.current = current;
    const { signal } = current;
    wait(true);
    try {
      let point = source === "pin" ? pin!.point : center;
      if (source === "device") {
        report("Finding your location…");
        const { coords, timestamp } = await locate();
        point = [coords.longitude, coords.latitude];
        if (
          ![...point, timestamp, coords.accuracy].every(Number.isFinite) ||
          Math.abs(point[0]) > 180 ||
          Math.abs(point[1]) > 85.051129 ||
          Math.abs(Date.now() - timestamp) > 15000 ||
          coords.accuracy <= 0 ||
          coords.accuracy > radius
        ) {
          if (!signal.aborted) report("Location is too old or imprecise. Try the map center.");
          return;
        }
      }
      if (signal.aborted || document.hidden) return;
      report("Finding public meeting points…");
      const area: Point = [Number(point[0].toFixed(3)), Number(point[1].toFixed(3))];
      const data = await call(signal, { skill: skill.trim(), radius, center: area });
      if (signal.aborted || document.hidden) return;
      const rows = (data as { results: Expert[] }).results;
      if (
        !Array.isArray(rows) ||
        rows.length > 20 ||
        !rows.every(
          (row) =>
            typeof row.name === "string" &&
            typeof row.venue === "string" &&
            typeof row.headline === "string" &&
            Array.isArray(row.subjects) &&
            row.subjects.every((s) => typeof s === "string") &&
            ["library", "campus", "coworking"].includes(row.kind) &&
            typeof row.profile === "string" &&
            row.profile.startsWith(origin + "/expert/") &&
            /^\/expert\/[0-9a-f-]{36}$/i.test(row.profile.slice(origin.length)) &&
            Number.isFinite(row.distance) &&
            row.distance >= 0 &&
            row.distance <= radius &&
            Array.isArray(row.point) &&
            row.point.length === 2 &&
            row.point.every(Number.isFinite) &&
            Math.abs(row.point[0]) <= 180 &&
            Math.abs(row.point[1]) <= 85.051129 &&
            metres(area, row.point) <= radius,
        )
      )
        throw Error();
      show(rows);
      report(
        rows.length
          ? rows.length +
              " nearby " +
              (rows.length === 1 ? "expert" : "experts") +
              " · Approximate straight-line distance"
          : "No matching experts. Try a different skill or a wider radius.",
      );
    } catch (e) {
      if (!signal.aborted)
        report(
          e === 429
            ? "Search limit reached. Try again later."
            : e === 400
              ? "Check the skill and search area."
              : e instanceof Error && e.message.startsWith("Location ")
                ? e.message
                : "Expert search unavailable. Please try again.",
        );
    } finally {
      if (!signal.aborted) wait(false);
    }
  }
  return (
    <>
      {onMap && (
        <button autoFocus className="surface expert-return" onClick={() => mapMode(false)}>
          <ArrowLeft size={18} />
          Back to experts · {venues.length} {venues.length === 1 ? "venue" : "venues"}
        </button>
      )}
      <dialog ref={dialog} className="near-panel experts" aria-labelledby="expert-title" onCancel={close}>
        <header>
          <UsersRound />
          <h2 id="expert-title">Find nearby experts</h2>
          <button aria-label="Close experts" onClick={close}>
            <X size={20} />
          </button>
        </header>
        <div className="near-body">
          {(profile || venue) && (
            <button className="expert-back" onClick={() => (profile ? inspect(null) : filter(null))}>
              <ArrowLeft size={17} />
              Back to results
            </button>
          )}
          {!profile && !venue && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void search();
                }}
              >
                <label className="expert-skill">
                  <Search size={19} />
                  <input
                    aria-label="Skill or subject"
                    autoComplete="off"
                    maxLength={80}
                    placeholder="Skill or subject, e.g. calculus"
                    value={skill}
                    onChange={(e) => {
                      reset();
                      type(e.target.value);
                    }}
                  />
                </label>
                <div className="near-controls">
                  <label>
                    Search around
                    <select
                      value={source}
                      onChange={(e) => {
                        reset();
                        choose(e.target.value);
                      }}
                    >
                      <option value="center">Map center</option>
                      <option disabled={!pin} value="pin">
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
                          {r < 1000 ? r + " m" : r / 1000 + " km"}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="near-origin" id="expert-sharing">
                  {source === "device"
                    ? "Use GPS once. "
                    : source === "pin"
                      ? pin?.name + " · "
                      : "Map center when opened · "}
                  Search shares your skill and approximate area with SkillSwaps, along with your radius. Distances are to public
                  venues.
                </p>
                <LegalLinks />
                {busy ? (
                  <button
                    key="cancel"
                    type="button"
                    className="near-submit"
                    onClick={() => {
                      reset();
                      report("Search cancelled.");
                    }}
                  >
                    Cancel search
                  </button>
                ) : (
                  <button key="submit" disabled={!origin || !skill.trim()} className="accent near-submit" aria-describedby="expert-sharing">
                    <Search size={18} />
                    {source === "device" ? "Use location and search" : "Search experts"}
                  </button>
                )}
              </form>
              <div className="near-status" role="status">
                {status}
              </div>
              {results.length > 0 && (
                <button className="near-submit expert-map" onClick={() => mapMode(true)}>
                  <MapPinned size={19} />
                  Show meeting points
                </button>
              )}
            </>
          )}
          {profile ? (
            <article>
              <h3>{profile.name}</h3>
              <p>{profile.headline}</p>
              <div className="expert-subjects">
                {profile.subjects.map((s) => (
                  <span key={s}>{s}</span>
                ))}
              </div>
              <strong>{profile.venue}</strong>
              <p>
                Public {profile.kind} · {distance(profile.distance)}
              </p>
              <button
                className="near-submit expert-map"
                onClick={() => {
                  close();
                  directions({ name: profile.venue, address: "", point: profile.point });
                }}
              >
                <Milestone size={18} />
                Directions to venue
              </button>
              <a href={profile.profile} target="_blank" rel="noopener noreferrer" className="accent">
                View on SkillSwaps <ArrowUpRight size={18} />
              </a>
              <p className="near-origin">
                Check session options on SkillSwaps. A meeting point does not indicate current presence or
                availability.
              </p>
            </article>
          ) : (
            <ol>
              {results
                .filter((r) => !venue || r.point.join() === venue)
                .map((r) => (
                  <li key={r.profile + r.point.join()}>
                    <button className="near-place" onClick={() => inspect(r)}>
                      <b>{venues.findIndex((v) => v.point.join() === r.point.join()) + 1}</b>
                      <span>
                        <strong>{r.name}</strong>
                        <small>{r.headline}</small>
                        <small>{r.venue}</small>
                      </span>
                      <b>{distance(r.distance)}</b>
                    </button>
                  </li>
                ))}
            </ol>
          )}
        </div>
      </dialog>
    </>
  );
}
