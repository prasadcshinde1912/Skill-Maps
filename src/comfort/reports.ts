export type Account = "A" | "B";
export type Issue = "Pothole" | "Rough road";
export type Report = { way: number; issue: Issue; at: number };
const key = (account: Account) => "skillmap.demo.road.v1." + account;
const day = 86400000;
const lifetime = 30 * day;

export function readReports(storage: Storage, account: Account, now = Date.now()): Report[] {
  const raw = storage.getItem(key(account));
  if (!raw) return [];
  if (raw.length > 8192) throw Error();
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length > 40) throw Error();
  return parsed
    .filter(
      (r) =>
        r &&
        Number.isSafeInteger(r.way) &&
        r.way > 0 &&
        ["Pothole", "Rough road"].includes(r.issue) &&
        Number.isSafeInteger(r.at) &&
        r.at <= now &&
        now - r.at < lifetime,
    )
    .map(({ way, issue, at }) => ({ way, issue, at }));
}
export function report(
  storage: Storage,
  account: Account,
  way: number,
  issue: Issue | null,
  now = Date.now(),
) {
  if (
    !Number.isSafeInteger(way) ||
    way <= 0 ||
    (issue !== null && issue !== "Pothole" && issue !== "Rough road")
  )
    throw Error();
  const rows = readReports(storage, account, now).filter((row) => row.way !== way);
  if (issue) rows.unshift({ way, issue, at: Math.floor(now / day) * day });
  if (rows.length > 40) throw Error();
  if (rows.length) storage.setItem(key(account), JSON.stringify(rows));
  else storage.removeItem(key(account));
  return rows;
}
export function clearReports(storage: Storage, account: Account) {
  storage.removeItem(key(account));
}
