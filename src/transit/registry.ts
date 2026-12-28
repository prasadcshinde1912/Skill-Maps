import type { Point } from "../map/config";
import { contains, type TransitProvider, type ScheduleSource } from "./provider.ts";
import type { Feed } from "./planner";
import { pune } from "./pune.ts";
import { helsinki } from "./helsinki.ts";

export const providers: readonly TransitProvider[] = [pune, helsinki];
export function regionFor(from?: Point, to?: Point) {
  if (!from && !to) return;
  return providers.find((r) => (!from || contains(r.bounds, from)) && (!to || contains(r.bounds, to)));
}

// Bound in-memory regional caches. Never fetch a catalog or load a feed on pan.
export function scheduleCache() {
  const loaded = new Map<string, Map<string, Feed>>();
  return async function read(region: TransitProvider, source: ScheduleSource, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!region.schedules.includes(source) || source.distribution !== "public")
      throw Error("Schedule unavailable");
    const existing = loaded.get(region.id)?.get(source.file);
    if (existing) return existing;
    const response = await fetch("/transit/" + source.file, { signal, credentials: "omit" });
    if (!response.ok) throw Error();
    const feed: Feed = await response.json();
    signal.throwIfAborted();
    if (
      feed.version !== source.version ||
      feed.start !== source.start ||
      feed.end !== source.end ||
      feed.mode !== source.mode ||
      !feed.patterns.length
    )
      throw Error("Snapshot mismatch");
    if (!loaded.has(region.id)) loaded.clear();
    const bucket = loaded.get(region.id) ?? new Map<string, Feed>();
    bucket.set(source.file, feed);
    loaded.set(region.id, bucket);
    return feed;
  };
}
export const readSchedule = scheduleCache();
