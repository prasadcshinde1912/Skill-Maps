import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  LocateFixed,
  Pause,
  RotateCcw,
  RotateCw,
  Route as RouteIcon,
  Square,
} from "lucide-react";
import { initial } from "./config";
import { locationError } from "./location";
import { deviations, maxRequests, quality, tracker, type Progress, type Fix } from "./guidance";
import type { Place, Mode, Route, Optimization } from "./navigation";
import { request } from "./Navigation";
import type { createMap } from "./engine";
import "./live.css";

export type Trip = { destination: Place; mode: Mode; optimization?: Optimization };
const distance = (m: number) => (m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(1) + " km");
function Maneuver({ type = "" }: { type?: string }) {
  if (type.startsWith("Destination")) return <Flag size={30} />;
  if (type === "Roundabout" || type === "TurnAroundRight") return <RotateCw size={30} />;
  if (type === "TurnAroundLeft") return <RotateCcw size={30} />;
  if (type.startsWith("Slight") || type.startsWith("Stay"))
    return type.endsWith("Left") ? <ArrowUpLeft size={30} /> : <ArrowUpRight size={30} />;
  if (type.endsWith("Right")) return <CornerUpRight size={30} />;
  if (type.endsWith("Left")) return <CornerUpLeft size={30} />;
  if (type === "Straight" || type === "StartAt") return <ArrowUp size={30} />;
  return <RouteIcon size={30} />;
}
type Engine = ReturnType<typeof createMap>;
export default function Live({
  engine,
  trip,
  stop,
}: {
  engine: RefObject<Engine | null>;
  trip?: Trip;
  stop: (notice?: string) => void;
}) {
  const [signal, setSignal] = useState("Waiting for GPS…");
  const [status, setStatus] = useState("");
  const [accuracy, setAccuracy] = useState<number>();
  const [progress, show] = useState<Progress & { eta: number }>();
  const [following, setFollowing] = useState(true);
  const [failed, setFailed] = useState(false);
  const [arrival, arrive] = useState(false);
  const [offline, setOffline] = useState(false);
  const controls = useRef<{ end: () => void; follow: () => void; retry: () => void } | null>(null);
  const finish = useEffectEvent((message?: string) => stop(message));
  useEffect(() => {
    const map = engine.current;
    if (!map || !window.isSecureContext || !navigator.geolocation || document.hidden) {
      queueMicrotask(() =>
        finish(
          !map ? "Wait for the map to load." : "Live location requires HTTPS or localhost and a visible tab.",
        ),
      );
      return;
    }
    const geo = navigator.geolocation;

    const currentMap = map;
    let watch: number | undefined, stale: ReturnType<typeof setTimeout> | undefined;
    let disposed = false,
      following = true,
      first = true,
      asking = false,
      blocked = false,
      requests = 0;
    let latest: Fix | undefined,
      lastTime = -Infinity,
      arrivalSince: number | undefined;
    let project: ReturnType<typeof tracker> | undefined;
    let controller: AbortController | undefined;
    const off = deviations();
    let cooldown = 0;
    if (trip) {
      map.origin(null);
      map.route(null);
      map.pin(trip.destination.point);
    }
    function clearWatch() {
      if (watch !== undefined) geo.clearWatch(watch);
      watch = undefined;
      clearTimeout(stale);
    }
    function pause() {
      following = false;
      setFollowing(false);
    }
    function online() {
      setOffline(false);
    }
    function disconnected() {
      setOffline(true);
      off.reset();
    }
    function release() {
      if (disposed) return;
      disposed = true;
      clearWatch();
      controller?.abort();
      currentMap.map.off("dragstart", pause);
      window.removeEventListener("offline", disconnected);
      window.removeEventListener("online", online);
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
      if (engine.current === currentMap) {
        currentMap.map.stop();
        currentMap.clearPosition();
        currentMap.map.jumpTo({ center: initial, zoom: 12.5, bearing: 0 });
      }
      if (trip && engine.current === currentMap) {
        currentMap.route(null);
        currentMap.pin(null);
      }
      latest = undefined;
      project = undefined;
      controls.current = null;
    }
    function hide() {
      release();
      finish();
    }
    function visibility() {
      if (document.hidden) hide();
    }
    function unreliable(message: string, keepDot = false) {
      latest = undefined;
      off.reset();
      arrivalSince = undefined;
      if (!keepDot) {
        currentMap.clearPosition();
        setAccuracy(undefined);
      }
      setSignal(message);
      show(undefined);
    }
    function update(fix: Fix) {
      if (!project || asking || blocked) return;
      const reading = project(fix);
      if (reading.offset > Math.max(35, fix.accuracy * 1.5)) {
        show(undefined);
        arrivalSince = undefined;
        setStatus("Off route · Checking your position");
        if (off.check(fix, reading.offset)) {
          if (Date.now() >= cooldown) void route(fix);
          else setStatus("Off route · Waiting to reroute");
        }
        return;
      }
      off.reset();
      setStatus("");
      if (reading.nearEnd) {
        arrivalSince ??= fix.timestamp;
        if (fix.timestamp - arrivalSince >= 2000) {
          clearWatch();
          latest = undefined;
          project = undefined;
          currentMap.clearPosition();
          arrive(true);
          show(undefined);
          return;
        }
      } else arrivalSince = undefined;
      if (reading.step.distance === 0 || reading.remaining <= 0) {
        show(undefined);
        setStatus("Near route end · Confirming GPS");
        return;
      }
      show({ ...reading, eta: fix.timestamp + reading.seconds * 1000 });
    }
    async function route(fix: Fix) {
      if (!trip || disposed || asking || document.hidden || quality(fix, Date.now())) return;
      if (requests >= maxRequests) {
        blocked = true;
        setFailed(false);
        setStatus("Navigation request limit reached. End navigation to stop GPS.");
        return;
      }
      if (!navigator.onLine) {
        disconnected();
        return;
      }
      asking = true;
      blocked = false;
      setFailed(false);
      off.reset();
      requests++;
      cooldown = Date.now() + 60000;
      controller = new AbortController();
      show(undefined);
      setStatus(project ? "Rerouting…" : "Finding a route…");
      try {
        const data = await request<Route>(
          { action: "route", from: fix.point, to: trip.destination.point, mode: trip.mode, optimization: trip.optimization },
          AbortSignal.any([controller.signal, AbortSignal.timeout(16000)]),
        );
        if (disposed || document.hidden) return;
        if (!data.steps?.length) throw new Error("Turn instructions unavailable for this route.");
        project = tracker({ ...data, steps: data.steps });
        currentMap.route(data, false);
        asking = false;
        setStatus("");
        if (latest && !quality(latest, Date.now())) update(latest);
      } catch (error) {
        if (disposed) return;
        blocked = true;
        setFailed(requests < maxRequests);
        setStatus(
          error instanceof Error && error.name === "Error"
            ? error.message
            : "Route unavailable. Check your connection.",
        );
      } finally {
        asking = false;
      }
    }
    function sample(position: GeolocationPosition) {
      if (disposed || document.hidden || watch === undefined) return;
      const { coords, timestamp } = position;
      const fix: Fix = { point: [coords.longitude, coords.latitude], accuracy: coords.accuracy, timestamp };
      if (timestamp <= lastTime) return;
      if (timestamp - lastTime >= 15000) {
        off.reset();
        arrivalSince = undefined;
      }
      const reason = quality(fix, Date.now());
      if (reason === "Invalid location" || reason === "Stale location") {
        unreliable(reason);
        return;
      }
      lastTime = timestamp;
      clearTimeout(stale);
      stale = setTimeout(
        () => unreliable("Stale location · Waiting for GPS"),
        Math.max(0, 15000 + timestamp - Date.now()),
      );
      currentMap.position(coords, false);
      setAccuracy(Math.ceil(coords.accuracy));
      if (reason) {
        unreliable(reason + (trip ? " · Guidance paused" : ""), true);
        return;
      }
      setSignal("");
      latest = fix;
      if (following) {
        currentMap.follow(first, !!trip);
        first = false;
      }
      if (trip && !project && !blocked && !asking) void route(fix);
      else update(fix);
    }
    function error(e: GeolocationPositionError) {
      if (disposed || watch === undefined) return;
      if (e.code === 1) {
        release();
        finish(locationError(e.code));
      } else unreliable(locationError(e.code));
    }
    if (!navigator.onLine) queueMicrotask(disconnected);
    map.map.on("dragstart", pause);
    window.addEventListener("offline", disconnected);
    window.addEventListener("online", online);
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);
    controls.current = {
      end: release,
      retry: () => {
        if (latest) void route(latest);
      },
      follow() {
        if (following) pause();
        else {
          following = true;
          setFollowing(true);
          if (latest) map.follow(true, !!trip);
        }
      },
    };
    try {
      watch = geo.watchPosition(sample, error, { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
      if (disposed) clearWatch();
    } catch {
      release();
      finish("Could not start live location. Check site permissions.");
    }
    return release;
  }, [engine, trip]);

  const turn = progress?.step.instruction;

  const eta = progress
    ? new Date(progress.eta).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";
  return (
    <section
      className={"surface live-panel" + (trip ? " guiding" : "")}
      aria-label={trip ? "Navigation" : "Live location"}
    >
      <div className="live-top">
        <strong>
          {trip ? { drive: "Drive", walk: "Walk", bicycle: "Cycle" }[trip.mode] + " · Beta" : "Live location"}
        </strong>
        {!arrival && accuracy !== undefined && <span>±{accuracy} m</span>}
        <button
          className="end-trip"
          onClick={() => {
            controls.current?.end();
            stop();
          }}
        >
          <Square size={13} fill="currentColor" />
          {trip ? "End navigation" : "Stop"}
        </button>
      </div>
      {trip && <div className="live-destination">To {trip.destination.name}</div>}
      <div role="status">
        {arrival ? (
          <strong>Reached the route end · GPS stopped</strong>
        ) : (
          <>
            {offline && <p>Offline · New routes unavailable</p>}
            {signal && <p>{signal}</p>}
            {status && <p>{status}</p>}
            {turn && (
              <div className="maneuver">
                <Maneuver type={turn.type} />
                <strong>{turn.text}</strong>
              </div>
            )}
          </>
        )}
      </div>
      {progress && (
        <>
          {progress.next && (
            <div className="upcoming">
              In {distance(progress.until)} · {progress.next.instruction.text}
            </div>
          )}
          <progress aria-label="Route progress" value={progress.fraction} max={1} />
          <div className="live-stats">
            <strong>{distance(progress.remaining)} left</strong> · ETA {eta}
          </div>
          <small>Estimated · No live traffic</small>
        </>
      )}
      {!arrival && (
        <div className="live-actions">
          <button aria-pressed={following} onClick={() => controls.current?.follow()}>
            {following ? <Pause size={16} /> : <LocateFixed size={17} />}
            {following ? "Pause follow" : "Recenter"}
          </button>
          {failed && (
            <button disabled={!!signal || offline} onClick={() => controls.current?.retry()}>
              Retry route
            </button>
          )}
        </div>
      )}
    </section>
  );
}
