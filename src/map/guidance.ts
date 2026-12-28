import type { Point } from "./config";
import type { Route } from "./navigation";

export type Step = {
  from_index: number;
  to_index: number;
  distance: number;
  time: number;
  instruction: { text: string; type?: string };
};
export type Guided = Route & { steps: Step[] };
export type Fix = { point: Point; accuracy: number; timestamp: number };
export type Progress = {
  step: Step;
  next?: Step;
  until: number;
  remaining: number;
  seconds: number;
  fraction: number;
  offset: number;
  nearEnd: boolean;
};
const radians = Math.PI / 180;
const delta = (x: number) => ((x + 540) % 360) - 180;
export function metres(a: Point, b: Point) {
  return 111195 * Math.hypot(delta(a[0] - b[0]) * Math.cos(((a[1] + b[1]) * radians) / 2), a[1] - b[1]);
}
export function quality(fix: Fix, now: number) {
  const [lng, lat] = fix.point;
  if (
    ![lng, lat, fix.accuracy, fix.timestamp].every(Number.isFinite) ||
    Math.abs(lng) > 180 ||
    Math.abs(lat) > 85.051129 ||
    fix.accuracy <= 0
  )
    return "Invalid location";
  if (now - fix.timestamp >= 15000 || fix.timestamp > now + 2000) return "Stale location";
  if (fix.accuracy > 35) return "Weak accuracy";
  return "";
}

// The service provides distance and duration. Geometry only estimates the fraction
// traversed within each step. Retain no position trace.
export function tracker(route: Guided) {
  const line = route.geometry.coordinates[0];
  const lengths = new Float64Array(line.length);
  for (let i = 1; i < line.length; i++) lengths[i] = lengths[i - 1] + metres(line[i - 1], line[i]);
  let previous = 0;
  return (fix: Fix): Progress => {
    const [x, y] = fix.point;
    const scale = 111195 * Math.cos(y * radians);
    let best = Infinity,
      along = 0,
      offset = Infinity;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i];
      const dx = delta(b[0] - a[0]) * scale,
        dy = (b[1] - a[1]) * 111195;
      const px = delta(x - a[0]) * scale,
        py = (y - a[1]) * 111195;
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(px - t * dx, py - t * dy);
      const position = lengths[i - 1] + t * (lengths[i] - lengths[i - 1]);
      // Prefer continuity where segments overlap or a route crosses itself.
      const score = distance + Math.min(16, Math.abs(position - previous) * 0.06);
      if (score < best) {
        best = score;
        along = position;
        offset = distance;
      }
    }
    if (offset <= Math.max(35, fix.accuracy * 1.5)) previous = along;
    let covered = 0,
      elapsed = 0,
      index = 0;
    const steps = route.steps;
    while (index < steps.length - 1 && lengths[steps[index].to_index] <= along) {
      covered += steps[index].distance;
      elapsed += steps[index].time;
      index++;
    }
    const step = steps[index];
    const start = lengths[step.from_index],
      end = lengths[step.to_index];
    const part = end > start ? Math.max(0, Math.min(1, (along - start) / (end - start))) : 1;
    const remaining = Math.max(0, route.distance - covered - part * step.distance);
    const seconds = Math.max(0, route.time - elapsed - part * step.time);
    const nearEnd =
      fix.accuracy <= 20 &&
      lengths[line.length - 1] - along <= 20 &&
      metres(fix.point, line[line.length - 1]) <= 20;
    return {
      step,
      next: steps[index + 1],
      until: step.distance * (1 - part),
      remaining,
      seconds,
      fraction: 1 - remaining / route.distance,
      nearEnd,
      offset,
    };
  };
}

export const maxRequests = 4;
export function deviations() {
  let since = 0,
    count = 0;
  function reset() {
    since = 0;
    count = 0;
  }
  return {
    reset,
    check(fix: Fix, offset: number) {
      if (fix.accuracy > 25 || offset <= Math.max(55, fix.accuracy * 2.5)) {
        reset();
        return false;
      }
      if (!count) since = fix.timestamp;
      count++;
      return count >= 3 && fix.timestamp - since >= 10000;
    },
  };
}
