import { readJson } from "../security/body.ts";
import { discover, query, type Query } from "./directory.ts";

export type Directory = {
  // Reviewed server configuration only. No user-supplied host, headers or credentials.
  origin: string;
  lookup: (input: Query, signal: AbortSignal) => Promise<Response>;
};
// The endpoint is supplied by a reviewed server registration, never by the caller.
export function publicDirectory(origin: string, endpoint: string, transport = fetch): Directory {
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    new URL(origin).origin !== origin ||
    !origin.startsWith("https://")
  )
    throw Error("Invalid directory configuration");
  return {
    origin,
    lookup: (input, signal) =>
      transport(url, {
        method: "POST",
        signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }),
  };
}
export function registration(origin?: string, token?: string, transport = fetch): Directory | null {
  if (!origin || !token || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  try {
    return publicDirectory(origin, origin + "/api/nearby-experts", (url, options) => {
      const headers = new Headers(options?.headers);
      headers.set("Authorization", "Bearer " + token);
      return transport(url, { ...options, headers });
    });
  } catch {
    return null;
  }
}
export function reply(status: number, data: object = {}) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
export async function experts(req: Request, provider: Directory | null, reserve: () => boolean | Promise<boolean>) {
  const url = new URL(req.url);
  if (
    req.method !== "POST" ||
    url.search ||
    !req.headers.get("host") ||
    req.headers.get("origin") !== url.protocol + "//" + req.headers.get("host") ||
    (req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin"
  )
    return reply(403);
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return reply(415);
  const input = query.safeParse(await readJson(req.body, 1024).catch(() => null));
  if (!input.success) return reply(400);
  if (!provider || req.signal.aborted) return reply(503);
  try {
    if ((await reserve()) !== true) return reply(429);
  } catch {
    return reply(503);
  }
  if (req.signal.aborted) return reply(503);
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(6000)]);
  try {
    const response = await provider.lookup(input.data, signal);
    if (
      !response.ok ||
      response.redirected ||
      response.headers.get("content-type")?.split(";")[0] !== "application/json"
    ) {
      void response.body?.cancel().catch(() => {});
      return reply(response.status === 429 ? 429 : 502);
    }
    const body = await readJson(response.body, 65536, 6000);
    signal.throwIfAborted();
    return reply(200, { results: discover(body, input.data, provider.origin) });
  } catch {
    return reply(signal.aborted ? 503 : 502);
  }
}
