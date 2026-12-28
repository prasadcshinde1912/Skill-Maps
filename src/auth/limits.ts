import {createHmac,hkdfSync} from "node:crypto";

// Stable endpoint number, burst and milliseconds per permit. Subject ranges
// are disjoint, including across key rotations. No client-supplied policy.
type Policy={id:number; burst:number; ms:number; subject?:[range:number,burst:number,ms:number]};
const policies={
  "sign-in/email":          {id:0,burst:16,ms:1500,subject:[0,8,10000]},
  "sign-up/email":          {id:1,burst:4,ms:10000,subject:[1,2,300000]},
  "send-verification-email":{id:2,burst:4,ms:15000,subject:[2,2,300000]},
  "request-password-reset": {id:3,burst:5,ms:12000,subject:[3,2,300000]},
  "reset-password":         {id:4,burst:6,ms:5000},
  "verify-email":           {id:5,burst:12,ms:2000},
  "sign-in/social":         {id:6,burst:10,ms:3000},
  "callback/google":        {id:7,burst:20,ms:1500},
  "update-user":            {id:8,burst:20,ms:1000,subject:[4,4,15000]},
  "revoke-other-sessions":  {id:9,burst:40,ms:500,subject:[5,6,5000]},
} satisfies Record<string,Policy>;

export type Limiter=(action:keyof typeof policies,identity?:string)=>Promise<number>; // 0 or Retry-After
type Query=(sql:string,args:(number|null)[])=>Promise<{rows:{allowed?:unknown}[]}>;

export function postgresLimiter(query:Query,secret:string,factor="1"):Limiter {
  if(!/^[1-4]$/.test(factor)||!secret) throw Error("Invalid limiter configuration");
  const scale=Number(factor);
  const key=Buffer.from(hkdfSync("sha256",secret,"SkillMap","auth-budget:v1",32));
  return async (action,identity)=>{
    const {id,burst,ms,subject}:Policy=policies[action];
    let slot=null;
    if(subject) {
      if(!identity) throw Error("Missing subject");
      const value=id<4?identity.toLowerCase():identity;
      const hash=createHmac("sha256",key).update(action+"\0"+value).digest();
      slot=10+subject[0]*65536+hash.readUInt16BE();
    }
    const result=await query("SELECT public.admit_auth($1,$2,$3,$4,$5,$6) AS allowed",
      [id,burst,ms*scale,slot,subject?.[1]??null,subject?subject[2]*scale:null]);
    const allowed=result.rows[0]?.allowed;
    if(typeof allowed!=="boolean") throw Error("Admission unavailable");
    // Conservative endpoint-only guidance; never publish subject debt.
    return allowed?0:Math.ceil(Math.max(ms,subject?.[2]??0)*scale/1000);
  };
}
