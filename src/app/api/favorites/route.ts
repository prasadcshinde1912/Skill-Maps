import "server-only";
import { config, getDatabase, getService } from "../../../auth/runtime";
import { favorites } from "../../../saved/gateway";

export const runtime = "nodejs";
export const POST = favorites(config, getService, getDatabase);
