import "server-only";
import { navigate } from "../../../map/navigation";
import type { openBudget } from "../../../map/budget";

export const runtime = "nodejs";
let budget: ReturnType<typeof openBudget> | undefined;
export async function POST(request: Request) {
  const key = process.env.GEOAPIFY_API_KEY;
  if (key?.trim() && !budget) {
    try {
      const { openBudget } = await import("../../../map/budget");
      budget ??= openBudget(".navigation.db");
    } catch {
      return Response.json({}, { status: 503, headers: { "Cache-Control": "private, no-store" } });
    }
  }
  return navigate(request, key, (routing) => budget!.reserve(routing));
}
