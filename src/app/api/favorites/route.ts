import { accountHandler } from "../../../auth/runtime";

export const runtime = "nodejs";
export const POST = accountHandler("favorites");
