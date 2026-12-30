import "server-only";
import { experts, reply, registration } from "../../../experts/gateway";
import type { openBudget } from "../../../map/budget";

// Never use the client request to select a host or supply upstream credentials.
const directory = registration(process.env.SKILLSWAPS_ORIGIN, process.env.SKILLMAP_DIRECTORY_TOKEN);
let budget: ReturnType<typeof openBudget> | undefined;
export function GET() {
  return reply(200, { origin: directory?.origin ?? null });
}
export async function POST(req: Request) {
  if (directory && !budget) {
    try {
      const { openBudget } = await import("../../../map/budget");
      budget ??= openBudget(".experts.db");
    } catch {
      return reply(503);
    }
  }
  return experts(req, directory, () => !!budget?.reserve(false));
}
