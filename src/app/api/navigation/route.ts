import "server-only";
import { navigate } from "../../../map/navigation";
import { reserve } from "../../../map/requestBudget";

export const runtime = "nodejs";
export async function POST(request: Request) {
  return navigate(request, process.env.GEOAPIFY_API_KEY, (routing) => reserve("navigation", routing));
}
