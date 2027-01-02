import "server-only";

// Liveness only: never leak configuration, query PostgreSQL or call providers.
export const runtime = "nodejs";
export function GET() {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
