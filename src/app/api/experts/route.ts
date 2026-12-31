import "server-only";
import { experts, reply, registration } from "../../../experts/gateway";
import { reserve } from "../../../map/requestBudget";

// Never use the client request to select a host or supply upstream credentials.
const directory =
  process.env.SKILLMAP_STANDALONE === "1"
    ? null
    : registration(process.env.SKILLSWAPS_ORIGIN, process.env.SKILLMAP_DIRECTORY_TOKEN);
export function GET() {
  return reply(200, { origin: directory?.origin ?? null });
}
export async function POST(req: Request) {
  return experts(req, directory, async () => !!(await reserve("experts", false)));
}
