import { LegalLinks } from "../app/LegalLinks";
import { BrandMark } from "../brand/Mark";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {Eye,EyeOff,X} from "lucide-react";
import {gsap} from "gsap";
import {useGSAP} from "@gsap/react";
import type {readiness} from "./config";
import {appName} from "../map/config";
import "./account.css";
import {sessionChanged,sessionEvent} from "./sessionEvents";

gsap.registerPlugin(useGSAP);
const titles={
  login:"Welcome back", signup:"Create an account", forgot:"Reset your password",
  resend:"Resend verification", verify:"Verify your email", reset:"Choose a new password", profile:"Your account",
};
type Mode=keyof typeof titles;
export type Entry={mode:Mode; token?:string; error?:string};
type Profile={name:string;email:string;expiresAt:string};
type Features=ReturnType<typeof readiness>&{mailInterrupted:boolean};
const actions={login:"sign-in/email",signup:"sign-up/email",forgot:"request-password-reset",
  resend:"send-verification-email",verify:"verify-email",reset:"reset-password",profile:"update-user"};
const buttons={login:"Sign in",signup:"Create account",forgot:"Request reset link",resend:"Request verification email",
  verify:"Verify email",reset:"Save new password",profile:"Save name"};

class RateLimited extends Error {}
async function request(path:string,body?:object,signal?:AbortSignal) {
  const response=await fetch("/api/auth/"+path,{
    method:body?"POST":"GET",cache:"no-store",redirect:"error",
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000),
    headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined,
  });
  if(response.status===429) throw new RateLimited(response.headers.get("retry-after")??"");
  if(!response.ok) throw response.status;
  if(["sign-in/email","sign-out","reset-password","confirm-account-deletion"].includes(path)) sessionChanged();
  return response.json();
}

export default function Panel({entry,close,signed,beforeGoogle}:{
  entry:Entry;close:()=>void;signed:(active:boolean)=>void;beforeGoogle:()=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useRef<HTMLHeadingElement>(null);
  const lock=useRef(false);
  const controller=useRef<AbortController|null>(null);
  const [mode,setMode]=useState(entry.mode);
  const [features,setFeatures]=useState<Features>();
  const [profile,setProfile]=useState<Profile>();
  const [email,setEmail]=useState("");
  const [name,setName]=useState("");
  const [notice,setNotice]=useState(entry.error??"");
  const [busy,setBusy]=useState(false);
  const [visible,setVisible]=useState(false);
  const [loading,setLoading]=useState(true);
  const [retry,setRetry]=useState(0);
  const [deleting,setDeleting]=useState(false);
  const [challenge,setChallenge]=useState(false);
  function dismiss() {
    dialog.current?.close();
    close();
  }
  const password=mode==="login"||mode==="signup"||mode==="reset";
  const paused=features?.mailInterrupted && ["signup","forgot","resend"].includes(mode);
  const allowed=!paused && features && (mode==="signup"?features.signup:mode==="login"?features.login:
    mode==="profile"?!!profile:mode==="resend"||mode==="verify"?features.verification:features.recovery);

  function go(next:Mode,message="") {
    setMode(next);setVisible(false);setNotice(message);setDeleting(false);setChallenge(false);
  }
  useGSAP(()=>{
    if(!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.from(".account-body",{opacity:0,y:8,duration:0.18,ease:"power2.out"});
    }
  },{scope:dialog,dependencies:[mode],revertOnUpdate:true});
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{el.close();controller.current?.abort();};
  },[]);
  useEffect(()=>{title.current?.focus();},[mode]);

  useEffect(()=>{
    const abort=new AbortController();
    controller.current=abort;
    (async()=>{
      const flags:Features=await request("status",undefined,abort.signal);
      if(abort.signal.aborted) return;
      setFeatures(flags);
      if(!flags.session||entry.token) return;
      try {
        const user:Profile=await request("account",undefined,abort.signal);
        if(abort.signal.aborted) return;
        setProfile(user);setName(user.name);signed(true);go("profile");
      } catch(code) {
        if(code!==401) throw code;
        window.dispatchEvent(new Event(sessionEvent));
        signed(false);
      }
    })().catch(()=>{
      if(!abort.signal.aborted) {
        setFeatures(undefined);setNotice("Account service unavailable. Please try again.");
      }
    }).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return ()=>abort.abort();
  },[retry,entry,signed]);

  useEffect(()=>{
    if(!profile) return;
    const timer=setTimeout(()=>{
      sessionChanged();
      setProfile(undefined);setName("");signed(false);go("login","Session expired. Sign in again.");
    },Math.max(0,Date.parse(profile.expiresAt)-Date.now()));
    return ()=>clearTimeout(timer);
  },[profile,signed]);

  async function submit(event?:FormEvent<HTMLFormElement>,special?:"google"|"logout"|"revoke") {
    event?.preventDefault();
    if(lock.current || (!allowed&&!special)) return;
    lock.current=true;setBusy(true);setNotice("");
    const signal=controller.current!.signal;
    const send=(path:string,body?:object)=>request(path,body,signal);
    try {
      if(special==="google") {
        const result=await send("sign-in/social",{});
        if(new URL(result.url).origin!=="https://accounts.google.com") throw 503;
        beforeGoogle();location.assign(result.url);return;
      }
      if(special==="logout"||special==="revoke") {
        await send(special==="logout"?"sign-out":"revoke-other-sessions",{});
        if(special==="logout") {
          setProfile(undefined);setName("");setEmail("");signed(false);go("login","Signed out.");
        } else setNotice("Other sessions revoked.");
        return;
      }
      const form=event!.currentTarget;
      const field=form.elements.namedItem("password") as HTMLInputElement|null;
      const pass=field?.value;
      if(field) field.value="";
      const data={
        login:{email,password:pass},signup:{name,email,password:pass},forgot:{email},resend:{email},
        verify:{token:entry.token},reset:{token:entry.token,newPassword:pass},profile:{name},
      };
      await send(actions[mode],data[mode]);
      if(mode==="login"||mode==="profile") {
        const user:Profile=await send("account");
        setProfile(user);setName(user.name);signed(true);go("profile",mode==="profile"?"Name updated.":"");
      } else if(mode==="verify"||mode==="reset") {
        go("login",mode==="verify"?"Email verified. Sign in to continue.":"Password reset. Sign in again.");
      } else go("login","Request accepted. If eligible, check your inbox and spam folder. Delivery isn’t confirmed.");
    } catch(code) {
      if(signal.aborted) return;
      if(mode==="profile"&&(code===401||code===403)) {
        window.dispatchEvent(new Event(sessionEvent));
        setProfile(undefined);setName("");signed(false);go("login","Session unavailable. Sign in again.");
      } else setNotice(code instanceof RateLimited?
        (/^[1-9]\d{0,3}$/.test(code.message)?`Too many attempts. Wait ${code.message} seconds and retry.`:"Too many attempts. Try again later."):
        code===503?"Account service temporarily unavailable. Try again later.":
        code===401?"Sign-in failed. Check your details and verify your email.":
        code===400?(entry.token?"Link invalid, expired or already used. Request another.":"Check your entries and try again."):
        "Account service unavailable. Please try again.");
    } finally {lock.current=false;setBusy(false);}
  }

  async function deletion(action:"request"|"cancel"|"confirm",event?:FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if(lock.current||!profile) return;
    lock.current=true;setBusy(true);setNotice("");
    const signal=controller.current!.signal;
    try {
      let body={};
      if(action==="confirm") {
        const form=event!.currentTarget;
        const code=form.elements.namedItem("deletionCode") as HTMLInputElement;
        const confirm=form.elements.namedItem("deletionConfirm") as HTMLInputElement;
        body={code:code.value.trim(),confirmation:confirm.value};
        code.value="";confirm.value="";
      }
      await request(action+"-account-deletion",body,signal);
      if(action==="request") {
        setChallenge(true);setNotice("Code requested. Check your verified email. Delivery isn’t confirmed.");
      } else if(action==="cancel") {
        setChallenge(false);setDeleting(false);setNotice("Deletion canceled.");
      } else {
        setProfile(undefined);setName("");setEmail("");signed(false);
        go("login","Account, saved places and sessions deleted.");
      }
    } catch(code) {
      if(signal.aborted) return;
      if(code===401||code===403) {
        sessionChanged();setProfile(undefined);setName("");signed(false);go("login","Session unavailable. Sign in again.");
      } else setNotice(code instanceof RateLimited?"Too many attempts. Wait and try again.":
        code===400?"Code invalid, canceled or expired. Request a new one.":
        "Deletion service unavailable. No deletion is confirmed; reopen your account before retrying.");
    } finally {lock.current=false;setBusy(false);}
  }

  return <dialog className="account" aria-labelledby="account-title" ref={dialog}
    onCancel={event=>{event.preventDefault();dismiss();}}>
    <div className="flex items-center justify-between">
      <div className="brand flex items-center"><BrandMark />{appName}</div>
      <button className="tool" aria-label="Close account" onClick={dismiss}><X/></button>
    </div>
    <div className="account-body">
      <h2 id="account-title" ref={title} tabIndex={-1}>{titles[mode]}</h2>
      <div className="data-notice">
        {mode==="profile" ? "Signing out leaves your account and Favorites in place. Account deletion requires a new email code and permanent confirmation." :
          mode==="signup" ? "Creating an account stores your name, email and password hash. Resend handles verification email. Sign-in uses a session cookie. Account deletion is available from your profile with email verification." :
          mode==="login" ? "Signing in uses your account details and a session cookie for up to seven days. You can explore without signing in." :
          "SkillMap uses your email or link to verify your identity. Resend handles account emails."}
        {features?.google && (mode==="login"||mode==="signup") && " Google sign-in shares profile details and your verified email with SkillMap."}
        <LegalLinks />
      </div>
      {loading?<p role="status">Checking account options…</p>:<>
        {features&&!allowed && <p className="auth-note">{paused?"Email service interrupted. Reopen in a minute to retry.":!features.session?
          "Accounts aren’t configured on this instance. You can still explore the map.":
          "Email delivery isn’t configured. This action is unavailable."}</p>}
        {notice&&<p role="status" className="auth-note">{notice}</p>}
        {!features?<button onClick={()=>{setLoading(true);setNotice("");setRetry(retry+1);}}>Retry</button>:<>
          {mode==="profile"&&<p>{profile?.email} · Verified</p>}
          {mode==="verify"&&<p>Confirm this email address for your account.</p>}
          {!deleting && <form key={mode} onSubmit={submit} aria-busy={busy}>
            <fieldset disabled={busy||!allowed}>
              {(mode==="signup"||mode==="profile")&&<label>Display name
                <input autoComplete="name" name="name" required maxLength={80} pattern=".*\S.*" value={name} onChange={e=>setName(e.target.value)}/>
              </label>}
              {mode!=="profile"&&mode!=="reset"&&mode!=="verify"&&<label>Email address
                <input type="email" name="email" autoComplete="username" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/>
              </label>}
              {password&&<label>{mode==="login"?"Password":"New password"}
                <span className="relative block">
                  <input type={visible?"text":"password"} name="password" required maxLength={128} minLength={mode==="login"?1:12}
                    autoComplete={mode==="login"?"current-password":"new-password"}/>
                  <button type="button" className="tool reveal" aria-label={visible?"Hide password":"Show password"}
                    onClick={()=>setVisible(!visible)}>{visible?<EyeOff/>:<Eye/>}</button>
                </span>
                {mode!=="login"&&<small>12–128 characters</small>}
              </label>}
              <button className="accent">{busy?"Please wait…":buttons[mode]}</button>
            </fieldset>
          </form>}
          {mode==="profile"&&deleting&&<section aria-label="Delete account">
            <p>Delete your account permanently? This removes your SkillMap profile, linked sign-in records, saved places and all sessions from the active database. You cannot undo this. Backups and provider records may remain.</p>
            {!features.verification||features.mailInterrupted?<p>Verified email delivery is unavailable. Deletion is blocked until it is available.</p>:
              <button disabled={busy} onClick={()=>deletion("request")}>{challenge?"Request a new code":"Send deletion code"}</button>}
            {challenge&&<form onSubmit={event=>deletion("confirm",event)} aria-busy={busy}>
              <fieldset disabled={busy}>
                <label>Email deletion code<input name="deletionCode" autoComplete="one-time-code" required maxLength={22} minLength={22}/></label>
                <label>Type DELETE to permanently delete your account<input name="deletionConfirm" autoComplete="off" required pattern="DELETE" maxLength={6}/></label>
                <button className="accent">Permanently delete account</button>
              </fieldset>
            </form>}
            <button disabled={busy} onClick={()=>deletion("cancel")}>Cancel deletion</button>
          </section>}
          <div className="auth-links">
            {(mode==="login"||mode==="signup")&&<>
              <button className="google" disabled={!features.google||busy} onClick={()=>submit(undefined,"google")}>
                Continue with Google{!features.google?" · Unavailable":""}
              </button>
              <button disabled={busy} onClick={()=>go(mode==="login"?"signup":"login")}>{mode==="login"?"Create an account":"Back to sign in"}</button>
            </>}
            {mode==="login"&&<>
              <button disabled={busy} onClick={()=>go("forgot")}>Forgot password?</button>
              <button disabled={busy} onClick={()=>go("resend")}>Resend verification</button>
            </>}
            {mode==="profile"&&!deleting?<>
              <button disabled={busy} onClick={()=>{setDeleting(true);setNotice("");}}>Delete account</button>
              <button disabled={busy} onClick={()=>submit(undefined,"revoke")}>Revoke other sessions</button>
              <button disabled={busy} onClick={()=>submit(undefined,"logout")}>Sign out</button>
            </>:mode!=="profile"&&mode!=="login"&&mode!=="signup"&&<button disabled={busy} onClick={()=>go("login")}>Back to sign in</button>}
          </div>
        </>}
      </>}
    </div>
  </dialog>;
}
