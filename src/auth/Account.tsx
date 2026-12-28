"use client";

import {useEffect, useRef, useState,useImperativeHandle,type Ref} from "react";
import dynamic from "next/dynamic";
import {CircleUserRound} from "lucide-react";
import {sessionChanged,listenForSessionChanges} from "./sessionEvents";
import type {Entry} from "./Panel";

const Panel=dynamic(()=>import("./Panel"),{ssr:false});
type Camera={zoom:number;bearing:number};

export default function Account({camera,restore,ref}:{
  ref:Ref<()=>void>;
  camera:()=>Camera|undefined;restore:(view:Camera)=>void;
}) {
  const [entry,setEntry]=useState<Entry|null>(null);
  const [signedIn,setSignedIn]=useState(false);
  const button=useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref,()=>()=>button.current?.click(),[]);
  useEffect(()=>listenForSessionChanges(()=>{
    setSignedIn(false);setEntry(null);
  }),[]);
  const restoreRef=useRef(restore);
  useEffect(()=>{
    const hash=window.location.hash;
    const link=/^#(verify|reset)=([\w.-]{10,2048})$/.exec(hash);
    const error=hash==="#oauth-error";
    if(link || error) history.replaceState(history.state,"",location.pathname);
    let returning=false;
    try {
      const raw=sessionStorage.getItem("skillmap-view");
      sessionStorage.removeItem("skillmap-view");
      if(raw) {
        const view=JSON.parse(raw);
        if(view.until>Date.now() && Number.isFinite(view.zoom) && view.zoom>=0 && view.zoom<=20 &&
          Number.isFinite(view.bearing) && Math.abs(view.bearing)<=180) {
          restoreRef.current(view);
          returning=true;sessionChanged();
        }
      }
    } catch { /* Optional tab storage may be unavailable. */ }
    if(link||error||returning) {
      const initial:Entry=link?{mode:link[1]==="verify"?"verify":"reset",token:link[2]}:
        {mode:"login",error:error?"Google sign-in could not be completed.":undefined};
      queueMicrotask(()=>setEntry(initial));
    }
  },[]);
  return <>
    <button ref={button} className="account-trigger surface mode flex items-center gap-2"
      aria-haspopup="dialog" aria-label={signedIn?"Account":"Sign in or view account"}
      onClick={()=>setEntry({mode:"login"})}>
      <CircleUserRound/><span>{signedIn?"Account":"Sign in"}</span>
    </button>
    {entry && <Panel entry={entry} signed={setSignedIn} close={()=>{
      setEntry(null);
      button.current?.focus();
    }} beforeGoogle={()=>{
      const view=camera();
      if(view) {
        try {sessionStorage.setItem("skillmap-view",JSON.stringify({...view,until:Date.now()+600000}));}
        catch { /* Sign-in can continue without restoring zoom. */ }
      }
    }}/>}
  </>;
}
