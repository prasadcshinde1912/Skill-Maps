import {z} from "zod";
import {readiness,type Config} from "./config.ts";
import type {Limiter} from "./limits.ts";
import {readJson} from "../security/body.ts";
import type {accountDeletion} from "./deletion.ts";

const email=z.email().max(254).toLowerCase();
const password=z.string().min(12).max(128);
const name=z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u);
const token=z.string().min(10).max(2048).regex(/^[\w.-]+$/);
const empty=z.strictObject({});
const inputs={
  "sign-in/email":z.strictObject({email,password:z.string().min(1).max(128)}),
  "sign-up/email":z.strictObject({email,password,name}),
  "send-verification-email":z.strictObject({email}),
  "request-password-reset":z.strictObject({email}),
  "reset-password":z.strictObject({token,newPassword:password}),
  "verify-email":z.strictObject({token}),
  "sign-in/social":empty,
  "sign-out":empty,
  "update-user":z.strictObject({name}),
  "revoke-other-sessions":empty,
};
type Action=keyof typeof inputs;
type Service={handler:(request:Request)=>Promise<Response>};
const mailActions=new Set(["sign-up/email","send-verification-email","request-password-reset"]);
async function mailReply(action:Action,result:Response,started:number) {
  // Only known eligibility outcomes are equivalent to an accepted request.
  const code=result.ok?undefined:(await result.json().catch(()=>null))?.code;
  const eligibleResponse=result.ok ||
    (action==="sign-up/email" && result.status===422 && code==="USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") ||
    (action==="send-verification-email" && result.status===400 &&
      (code==="EMAIL_ALREADY_VERIFIED" || code==="EMAIL_MISMATCH")) ||
    (action!=="sign-up/email" && result.status===404 && code==="USER_NOT_FOUND");
  // No transaction is held. Slow paths may still exceed this floor.
  const delay=350-(performance.now()-started);
  if(delay>0) await new Promise(resolve=>setTimeout(resolve,delay));
  // None of these actions signs in; never disclose account-dependent cookies.
  if(eligibleResponse) return reply({ok:true},202);
  if(["FAILED_TO_CREATE_USER","EMAIL_PASSWORD_SIGN_UP_DISABLED","VERIFICATION_EMAIL_NOT_ENABLED",
    "RESET_PASSWORD_DISABLED"].includes(code)) return error(503);
  return error(400);
}
const callback="callback/google";
const privateHeaders={"Cache-Control":"private, no-store, max-age=0","Referrer-Policy":"no-referrer"};
function reply(data:unknown,status=200,source?:Response) {
  const response=Response.json(data,{status,headers:privateHeaders});
  for(const cookie of source?.headers.getSetCookie()??[]) response.headers.append("set-cookie",cookie);
  return response;
}
function error(status:number,retry=60) {
  const response=reply({error:status===503?"Service unavailable":"Request declined"},status);
  if(status===429) response.headers.set("Retry-After",String(retry));
  return response;
}
function oauthReturn(origin:string,source?:Response) {
  const ok=source?.headers.get("location")===origin+"/";
  const response=new Response(null,{status:303,headers:{...privateHeaders,location:origin+(ok?"/":"/#oauth-error")}});
  if(ok) for(const cookie of source!.headers.getSetCookie()) response.headers.append("set-cookie",cookie);
  return response;
}

export async function readBody(req:Request) {
  if(req.headers.get("content-type")?.split(";")[0]!=="application/json" || !req.body) return null;
  return readJson(req.body,8192).catch(()=>null);
}

export async function verifiedSession(service:Service,origin:string,headers:Headers) {
  const result=await service.handler(new Request(origin+"/api/auth/get-session",{headers}));
  if(!result.ok) return error(result.status>=500?503:401);
  const current=await result.json();
  if(!current?.user?.id || current.session?.userId!==current.user.id ||
    !(Date.parse(current.session.expiresAt)>Date.now())) return error(401);
  if(current.user.emailVerified!==true) return error(403);
  return current as {user:{id:string;name:string;email:string};session:{id:string;expiresAt:string}};
}

export function gateway(config:Config,service:()=>Service,admit:Limiter,mailAvailable=()=>true, deletion?:ReturnType<typeof accountDeletion>) {
  const features=readiness(config);
  return async (req:Request)=>{
    const url=new URL(req.url);
    const path=url.pathname.slice("/api/auth/".length);
    if(deletion && ["request-account-deletion","cancel-account-deletion","confirm-account-deletion"].includes(path)) {
      return deletion(req,path as Parameters<typeof deletion>[1]);
    }

    const action=url.pathname.slice("/api/auth/".length) as Action | "status" | "account" | typeof callback;
    const get=action==="status"||action==="account"||action===callback;
    if(!url.pathname.startsWith("/api/auth/") || (!get&&!Object.hasOwn(inputs,action)) ||
      (action!==callback&&url.search)) return error(404);
    if(req.method!==(get?"GET":"POST")) return error(405);
    if(action==="status") return reply({...features,mailInterrupted:!!config.mail&&!mailAvailable()});
    if(!config.core) return error(503);
    const {origin}=config.core;
    if(url.origin!==origin || (!get && req.headers.get("origin")!==origin)) return error(403);
    const headers=new Headers({cookie:req.headers.get("cookie")??""});
    const base=origin+"/api/auth/";
    try {
      if(action===callback) {
        if(!features.google || url.search.length>8192) return oauthReturn(origin);
        if(!url.searchParams.get("state")) return oauthReturn(origin);
        const retry=await admit(action);
        if(retry) return new Response(`Too many attempts. Wait ${retry} seconds, then restart Google sign-in.`,{
          status:429,headers:{...privateHeaders,"Retry-After":String(retry)}});
        return oauthReturn(origin,await service().handler(new Request(base+callback+url.search,{headers})));
      }
      if(action==="sign-in/social"&&!features.google) return error(503);
      if(!config.mail && (mailActions.has(action)||action==="reset-password"||action==="verify-email")) return error(503);
      if(mailActions.has(action)&&!mailAvailable()) return error(503);
      const parsed=action==="account"?null:inputs[action].safeParse(await readBody(req));
      if(parsed&&!parsed.success) return error(400);
      let identity:string|undefined;
      if(action==="account"||action==="update-user"||action==="revoke-other-sessions") {
        const current=await verifiedSession(service(),origin,headers);
        if(current instanceof Response) return current;
        if(action==="account") {
          const {name,email}=current.user;
          return reply({name,email,expiresAt:current.session.expiresAt});
        }
        identity=current.user.id;
      }
      const body=parsed!.data;
      if(action!=="sign-out") {
        if("email" in body) identity=body.email;
        try {
          const retry=await admit(action,identity);
          if(retry) return error(429,retry);
        } catch {
          // Only verified self-service termination may proceed on limiter failure.
          if(action!=="revoke-other-sessions") return error(503);
        }
      }
      headers.set("origin",origin);
      headers.set("content-type","application/json");
      // Never forward arbitrary request fields, redirects, provider IDs or headers.
      const payload=action==="sign-in/social" ? {
        provider:"google",callbackURL:origin+"/",errorCallbackURL:origin+"/",disableRedirect:true,
      } : body;
      const request=action==="verify-email" && "token" in body ?
        new Request(base+action+"?token="+encodeURIComponent(body.token),{headers}) :
        new Request(base+action,{method:"POST",headers,body:JSON.stringify(payload)});
      const started=performance.now();
      const result=await service().handler(request);
      if(result.status>=500) return error(503);
      if(result.status===429) return error(429);
      if(mailActions.has(action)) return mailReply(action,result,started);
      if(!result.ok) {
        if(action==="sign-in/email") return error(401);
        return error(400);
      }
      if(action==="sign-in/social") {
        const target=new URL((await result.json()).url);
        if(target.origin!=="https://accounts.google.com"||
          target.searchParams.get("redirect_uri")!==base+callback) return error(503);
        return reply({url:target.href},200,result);
      }
      // Better Auth bodies can include tokens and full records. Send only cookies.
      return reply({ok:true},200,result);
    } catch {
      return action===callback?new Response("Google sign-in unavailable. Return to SkillMap and try again later.",
        {status:503,headers:privateHeaders}):error(503);
    }
  };
}
