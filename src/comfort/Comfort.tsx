import { useEffect, useRef, useState } from "react";
import { Flag, Route as RouteIcon } from "lucide-react";
import type { Mode, Optimization, Route } from "../map/navigation";
import type { Point } from "../map/config";
import { request } from "../map/Navigation";
import {
  assess,
  choices,
  distribution,
  evidenceConfidence,
  indexWays,
  samePath,
  type Candidate,
  type Option,
  type Quality,
} from "./quality";
import { load, regionFor } from "./regions";
import { clearReports, readReports, report, type Account, type Issue, type Report } from "./reports";
import "./comfort.css";

function percent(n: number) {
  if (n > 0 && n < 0.01) return "<1%";
  if (n > 0.99 && n < 0.999999) return ">99%";
  return Math.round(n * 100) + "%";
}
function duration(seconds: number) {
  const s = Math.round(seconds);
  if (!s) return "<1 s";
  return [
    s >= 3600 ? Math.floor(s / 3600) + " h" : "",
    s >= 60 && s % 3600 >= 60 ? Math.floor((s % 3600) / 60) + " min" : "",
    s % 60 ? (s % 60) + " s" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
function delta(seconds: number) {
  if (seconds === 0) return "Best ETA";
  return "+" + duration(seconds);
}

function Reports({ matches }: { matches: Quality["matches"] }) {
  const [account, setAccount] = useState<Account>("A");
  const [id, setId] = useState(0);
  const [rows, setRows] = useState<Report[]>([]);
  const [message, setMessage] = useState("");
  const selected = matches.find((m) => m.way.id === id) ?? matches[0];
  const current = rows.find((row) => row.way === selected?.way.id);
  function apply(read: () => Report[], notice = "") {
    try {
      setRows(read());
      setMessage(notice);
    } catch {
      setRows([]);
      setMessage("Local storage unavailable or full. Clear this demo’s reports to retry.");
    }
  }
  function save(issue: Issue | null) {
    apply(
      () => report(localStorage, account, selected.way.id, issue),
      issue ? "Saved on this device." : "Removed.",
    );
  }
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) apply(() => readReports(localStorage, account));
      }}
    >
      <summary>
        <Flag size={14} /> Road report · simulation
      </summary>
      <small>
        Shared device demo. Stores a public way ID, issue and date locally for this demo profile. Ignored
        after 30 days. Never uploaded or used in rankings.
      </small>
      <label>
        Simulated account
        <select
          value={account}
          onChange={(event) => {
            const next = event.target.value as Account;
            setAccount(next);
            apply(() => readReports(localStorage, next));
          }}
        >
          <option value="A">Demo A</option>
          <option value="B">Demo B</option>
        </select>
      </label>
      {selected ? (
        <>
          <label>
            Public road section
            <select
              value={selected.way.id}
              onChange={(e) => {
                setId(Number(e.target.value));
                setMessage("");
              }}
            >
              {matches.map((m) => (
                <option key={m.way.id} value={m.way.id}>
                  {m.way.name || "OSM way " + m.way.id} · {Math.round(m.start)} m from start
                </option>
              ))}
            </select>
          </label>
          <small>
            Way {selected.way.id} · {selected.way.surface ?? "surface unknown"} ·{" "}
            {selected.way.smoothness?.replaceAll("_", " ") ?? "smoothness unknown"} · edited{" "}
            {selected.way.edited}
          </small>
          {current && (
            <b>
              Unverified · {current.issue} · {new Date(current.at).toISOString().slice(0, 10)}
            </b>
          )}
          <div className="road-actions">
            {(["Pothole", "Rough road"] as const).map((issue) => (
              <button key={issue} aria-pressed={current?.issue === issue} onClick={() => save(issue)}>
                {issue}
              </button>
            ))}
            {current && <button onClick={() => save(null)}>Remove</button>}
          </div>
        </>
      ) : (
        <small>Reporting requires a matched public road section.</small>
      )}
      <button
        className="road-link"
        onClick={() =>
          apply(() => {
            clearReports(localStorage, account);
            return [];
          }, "Demo reports cleared.")
        }
      >
        Clear Demo {account} reports
      </button>
      <div role="status">{message}</div>
    </details>
  );
}

type Props = {
  base: Route;
  mode: Mode;
  from: Point;
  to: Point;
  pick: (candidate: Candidate | null) => void;
  compact: boolean;
  setCompact: (value: boolean) => void;
};
export default function Comfort({ base, mode, from, to, pick, compact, setCompact }: Props) {
  const [options, setOptions] = useState<Option[]>([]);
  const [choice, choose] = useState("Fastest");
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, say] = useState("");
  const [loadedAt, setLoadedAt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const region = regionFor(base) ?? options.map((o) => regionFor(o.route)).find(Boolean);
  const variants: Optimization[] = mode === "drive" ? ["short", "less_maneuvers"] : ["short"];
  useEffect(() => {
    function stopHidden() {
      if (!document.hidden || !pending.current) return;
      pending.current.abort();
      pending.current = null;
      setBusy(false);
    }
    document.addEventListener("visibilitychange", stopHidden);
    return () => {
      document.removeEventListener("visibilitychange", stopHidden);
      pending.current?.abort();
    };
  }, []);
  async function compare() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setBusy(true);
    say("");
    const list: Candidate[] = [{ route: base }];
    let error = "";
    try {
      for (const optimization of variants) {
        const route = await request<Route>(
          { action: "route", from, to, mode, optimization },
          AbortSignal.any([signal, AbortSignal.timeout(16000)]),
        );
        signal.throwIfAborted();
        const duplicate = list.findIndex((existing) => samePath(route, existing.route));
        if (duplicate < 0) list.push({ route, optimization });
        else if (list[duplicate].route.time > route.time) list[duplicate] = { route, optimization };
      }
    } catch (e) {
      error = "Comparison incomplete. " + (e as Error).message;
    }
    if (signal.aborted) return;
    let grid: ReturnType<typeof indexWays> = new Map();
    let timestamp = 0;
    try {
      const sample = list.filter((o) => o.route.distance <= 100000).map((o) => regionFor(o.route)).find(Boolean);
      if (sample) {
        const data = await load(sample, signal);
        grid = indexWays(data.extract);
        timestamp = data.loadedAt;
      }
    } catch {
      error += " Road data unavailable.";
    }
    if (signal.aborted) return;
    const assessed = list
      .map((o) => ({ ...o, quality: assess(o.route, mode, grid) }))
      .sort((a, b) => a.route.time - b.route.time);
    pending.current = null;
    setLoadedAt(timestamp);
    setOptions(assessed);
    setIndex(0);
    choose("Fastest");
    pick(assessed[0]);
    setBusy(false);
    say(error);
  }
  function close() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setOptions([]);
    say("");
    setCompact(false);
    pick(null);
  }
  if (!options.length)
    return (
      <section className="comfort">
        <button className="compare-roads" onClick={busy ? close : compare}>
          <RouteIcon size={17} />
          {busy ? "Cancel comparison" : "Compare comfort routes"}
          <span>Beta</span>
        </button>
        <small>
          {busy
            ? "Comparing route estimates…"
            : "Sends the same stops to Geoapify for up to " +
              variants.length +
              " extra " +
              (variants.length === 1 ? "route" : "routes") +
              ". Pune road sample only."}
        </small>
      </section>
    );
  const current = options[index],
    q = current.quality;
  const { fastest, smoothest, balanced } = choices(options);
  const tabs = [
    ["Fastest", fastest],
    ["Smoothest", smoothest],
    ["Balanced", balanced],
  ] as const;
  function select(label: string, o: Option) {
    setIndex(options.indexOf(o));
    choose(label);
    pick(o);
  }
  const edits = q.matches.map((m) => m.way.edited).sort();
  const conditions = distribution(q.matches, "smoothness");
  const surfaces = distribution(q.matches, "surface");
  const snapshotDays = region ? Math.floor((loadedAt - Date.parse(region.date)) / 86400000) : 0;
  const confidence = evidenceConfidence(q, loadedAt, region?.date ?? "");
  return (
    <section className={compact ? "comfort compact-road" : "comfort comparing"} aria-label="Comfort Route">
      <div className="road-title">
        <b>Comfort Route</b>
        <button className="road-link" onClick={() => setCompact(!compact)}>
          {compact ? "Road details" : "Map view"}
        </button>
        <button className="road-link" onClick={close}>
          Reset
        </button>
      </div>
      <div className="road-tabs">
        {tabs.map(([name, option]) => (
          <button
            key={name}
            disabled={!option}
            aria-pressed={choice === name}
            onClick={() => option && select(name, option)}
          >
            {name}
            <span>{option ? delta(option.route.time - fastest.route.time) : "Unknown"}</span>
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {notice && <small>{notice}</small>}
        <small className="road-note">
          {options.length === 1
            ? "Only one distinct route returned."
            : !smoothest
              ? "Insufficient comparable smoothness data."
              : smoothest === fastest
                ? "Fastest also ranks smoothest on mapped sections."
                : "Comparing rated sections only."}
        </small>
        {options.length > 1 && (
          <label>
            Preview route
            <select value={index} onChange={(e) => select("Manual", options[Number(e.target.value)])}>
              {options.map((o, i) => (
                <option key={i} value={i}>
                  Route {i + 1} · {duration(o.route.time)} · {percent(o.quality.coverage)} rated
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="road-title">
          <b>
            {duration(current.route.time)} ·{" "}
            {current.route.distance < 1000
              ? Math.round(current.route.distance) + " m"
              : (current.route.distance / 1000).toFixed(1) + " km"}
          </b>
          <span>
            {current.route.time === fastest.route.time
              ? "Lowest ETA returned"
              : delta(current.route.time - fastest.route.time) + " vs fastest"}
          </span>
        </div>
        <small className="coverage-label">
          Smoothness coverage {percent(q.coverage)} · Surface {percent(q.surface)}
        </small>
        <div className="road-bar">
          <i style={{ width: 100 * Math.min(q.coverage, 1) + "%" }} />
        </div>
        {!compact && !q.limited && loadedAt > 0 && (
          <small>
            Matched {percent(q.matched)} · {Math.round(q.ratedMetres)} m rated. {q.ambiguous > 0 && (
              <>Parallel-road ambiguity {percent(q.ambiguous)}. </>
            )}
            Matched but ungraded {percent(Math.max(0, q.matched - q.coverage))}. No reliable match {percent(Math.max(0, 1 - q.matched - q.ambiguous))}.
          </small>
        )}
        {conditions.length > 0 && (
          <small>
            Rated stretches:{" "}
            {conditions
              .map(({ tag, length }) => tag + " (" + (length < 1 ? "<1" : Math.round(length)) + " m)")
              .join(", ")}
          </small>
        )}
        {surfaces.length > 0 && <small>Mapped surfaces: {surfaces.map((item) => item.tag).join(", ")}</small>}
        <small className="road-confidence">
          Confidence: {confidence} ·{" "}
          {q.limited
            ? "Over 100 km, no road assessment."
            : !regionFor(current.route)
              ? "Outside sample. Road quality unknown."
              : q.coverage
                ? percent(1 - q.coverage) + " unrated."
                : "Road quality unknown."}
        </small>
        {loadedAt > 0 && region && (
          <small>
            {region.name} ·{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              © OpenStreetMap
            </a>{" "}
            · snapshot <time>{region.date}</time> {snapshotDays >= 0 && "(" + snapshotDays + "d old)"}
            {edits.length > 0 && (
              <>
                {" "}
                · oldest edit <time>{edits[0]}</time>
              </>
            )}
          </small>
        )}
      </div>
      <small className="road-caution">No live traffic or safety guarantee.</small>
      <details>
        <summary>How choices work</summary>
        <small>
          Fastest uses the lowest Geoapify ETA returned. Smoothest compares distance-weighted OSM smoothness
          grades. Balanced trades one grade for 10% more time. Choices can share a route. Comfort ranking
          needs at least two routes, each with 35% and 50 m rated, within 20 percentage points of the others.
          Map matching is approximate. Confidence describes the coverage and age of mapped evidence, not
          current road safety or ride quality. Surface alone does not establish condition. Edit dates are not
          inspections.
        </small>
      </details>
      <Reports key={index} matches={q.matches} />
    </section>
  );
}
