import type { Config } from "./config.ts";

export type Message = {kind:"verify"|"reset"|"changed"; email:string; token?:string};
export type Send = (message:Message)=>Promise<void>;

export async function deliver(mail:NonNullable<Config["mail"]>, origin:string, message:Message) {
  const {email,kind,token}=message;
  const subject = {verify:"Verify your email", reset:"Reset your password", changed:"Password changed"}[kind];
  const text = kind==="changed" ?
    "Your SkillMap password was reset. Existing sessions were revoked. If this was unexpected, recover your account immediately." :
    `${subject} within ${kind==="verify"?60:15} minutes:\n${origin}/#${kind}=${encodeURIComponent(token!)}\n\nIf you didn't request this, ignore this message.`;
  try {
    const response=await fetch("https://api.resend.com/emails",{
      method:"POST", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(6000),
      headers:{Authorization:`Bearer ${mail.key}`, "Content-Type":"application/json"},
      body:JSON.stringify({from:mail.from,to:[email],subject:`SkillMap · ${subject}`,text}),
    });
    if(response.status===429) return "limited";
    if(!response.ok) return response.status>=500?"unavailable":"rejected";
    return typeof (await response.json()).id==="string"?"accepted":"unavailable";
  } catch { return "unavailable"; }
}
