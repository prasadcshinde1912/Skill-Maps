import { accountHandler } from "../../../../auth/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handle = accountHandler("auth");
export { handle as GET, handle as POST };
