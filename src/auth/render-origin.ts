// Next's Node server constructs request.url from its listening hostname and
// port. Render terminates HTTPS at its edge before forwarding HTTP to that port.
// Only the explicitly configured Render beta may translate this internal URL.
type Env = Record<string, string | undefined>;

export function renderAccountRequest(request: Request, env: Env): Request | null {
  if (env.SKILLMAP_BETA_ALLOW_ACCOUNTS !== "1") return request;
  if (env.NODE_ENV !== "production" || env.SKILLMAP_STANDALONE !== "1" ||
      env.SKILLMAP_WORKERS_BUILD === "1" || !/^\d+$/.test(env.PORT ?? "")) return null;
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  let configured: URL, incoming: URL;
  try { configured = new URL(env.RENDER_EXTERNAL_URL ?? ""); incoming = new URL(request.url); }
  catch { return null; }
  if (configured.protocol !== "https:" || !configured.hostname.endsWith(".onrender.com") ||
      configured.origin !== env.RENDER_EXTERNAL_URL || configured.origin !== env.BETTER_AUTH_URL ||
      request.headers.get("host") !== configured.host) return null;
  // Never derive the public origin from Forwarded/X-Forwarded-* or the request's
  // Host. Host is only checked against the server's one configured destination.
  if (incoming.origin === configured.origin) return request;
  if (![`http://0.0.0.0:${port}`,`https://0.0.0.0:${port}`].includes(incoming.origin)) return null;
  if (incoming.username || incoming.password || incoming.hash) return null;
  configured.pathname = incoming.pathname;
  configured.search = incoming.search;
  // Preserve method, body stream, abort signal and original Origin header. The
  // existing gateway still enforces same-origin POST, state and cookie checks.
  return new Request(configured.href,request);
}
