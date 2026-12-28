import {gateway} from "../../../../auth/gateway";
import {admit,config,getService,mailAvailable} from "../../../../auth/runtime";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const handle=gateway(config,getService,admit,mailAvailable);
export {handle as GET,handle as POST};
