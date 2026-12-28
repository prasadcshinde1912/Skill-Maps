"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bookmark, Crosshair, LocateFixed, Maximize, Minus, Minimize, Moon, Plus, Sun, X } from "lucide-react";
import { appName, initial, type Point } from "./config";
import { locate } from "./location";
import Navigation,{type Controls} from "./Navigation";
import Account from "../auth/Account";
import dynamic from "next/dynamic";
import type { Place } from "./navigation";
import type { Favorite } from "../saved/Drawer";
import { sessionEvent } from "../auth/sessionEvents";
import type { createMap } from "./engine";

const Drawer=dynamic(()=>import("../saved/Drawer"),{ssr:false});

function Tool({label, children, action, accent=false}:{
  label:string; children:ReactNode; action:()=>void; accent?:boolean;
}) {
  return <button type="button" className={accent?"tool accent":"tool"} aria-label={label} title={label} onClick={action}>{children}</button>;
}

const format = ([lng,lat]:Point)=>`${lat.toFixed(5)}, ${lng.toFixed(5)}`;

export default function Explorer() {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<ReturnType<typeof createMap>|null>(null);
  const pendingView=useRef<{zoom:number;bearing:number}|null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const nav=useRef<Controls>(null);
  const account=useRef<()=>void>(null);
  const trigger=useRef<HTMLElement|null>(null);
  const [drawer,setDrawer]=useState<{selection:Place|null;stopLabel:string}|null>(null);
  const privateView=useRef(false);
  const session=useRef<string|null>(null);
  const expiry=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);

  function openDrawer(selection:Place|null){
    trigger.current=document.activeElement as HTMLElement;
    setDrawer({selection,stopLabel:nav.current?.stopLabel??"Directions"});
  }
  function closeDrawer(){
    setDrawer(null);
    trigger.current?.focus();
  }
  function clearPrivate(){
    clearTimeout(expiry.current);
    session.current=null;
    if(privateView.current){
      nav.current?.reset();
      engine.current?.map.jumpTo({center:initial,zoom:12.5,bearing:0});
      privateView.current=false;
    }
  }
  function watchSession(stamp:string,expiresAt:string){
    if(session.current && stamp!==session.current){
      clearPrivate();closeDrawer();return false;
    }
    session.current=stamp;
    clearTimeout(expiry.current);
    expiry.current=setTimeout(()=>{clearPrivate();setDrawer(null)},Math.max(0,Date.parse(expiresAt)-Date.now()));
    return true;
  }
  function openFavorite(place:Favorite,direct:boolean){
    closeDrawer();
    privateView.current=true;
    nav.current?.openSaved(place,direct);
  }
  useEffect(()=>{
    const invalidate=()=>{clearPrivate();setDrawer(null)};
    window.addEventListener(sessionEvent,invalidate);
    window.addEventListener("pagehide",invalidate);
    return ()=>{
      clearTimeout(expiry.current);
      window.removeEventListener(sessionEvent,invalidate);
      window.removeEventListener("pagehide",invalidate);
    };
  },[]);
  const needle = useRef<SVGSVGElement>(null);
  const [dark,setDark] = useState(false);
  const [center,setCenter] = useState(initial);

  const [status,setStatus] = useState("Loading map…");
  const [notice,setNotice] = useState("");
  const [full,setFull] = useState<boolean|null>(null);
  const [busy,setBusy] = useState(false);

  function clear() {
    engine.current?.clearPosition();
    setNotice("");
  }

  useEffect(()=>{
    let disposed=false;
    const fullscreen=()=>setFull(document.fullscreenEnabled ? !!document.fullscreenElement : null);
    const offline=()=>setStatus("Offline. Map updates need a connection.");
    const online=()=>engine.current?.style();
    const timeout=setTimeout(()=>setStatus(s=>s==="Loading map…"?"Map loading timed out.":s),25000);
    document.addEventListener("fullscreenchange",fullscreen);
    window.addEventListener("offline",offline);
    window.addEventListener("online",online);
    import("./engine").then(({createMap})=>{
      if(disposed || !host.current) return;
      fullscreen();
      engine.current=createMap(host.current,false,{
        move:setCenter, status:setStatus, select:p=>nav.current?.pick(p),
        rotate:angle=>{if(needle.current) needle.current.style.transform=`rotate(${angle}deg)`},
      });
      if(pendingView.current) engine.current.map.jumpTo(pendingView.current);
      if(!navigator.onLine) offline();
    }).catch(()=>{
      if(!disposed) setStatus("Map unavailable. Check your connection and enable WebGL 2 graphics.");
    });
    return ()=>{
      disposed=true;
      clearTimeout(timeout);
      document.removeEventListener("fullscreenchange",fullscreen);
      window.removeEventListener("offline",offline);
      window.removeEventListener("online",online);
      engine.current?.destroy();
      engine.current=null;
    };
  },[]);

  async function findMe() {
    dialog.current?.close();
    setBusy(true);
    nav.current?.reset();
    clear();
    try {
      const {coords}=await locate();
      if(Math.abs(coords.latitude)>85.051129) throw new Error("Outside this map’s latitude range.");
      engine.current?.position(coords);
      setNotice(`Device location · accurate to about ${Math.ceil(coords.accuracy)} m`);
    } catch(error) {
      setNotice(error instanceof Error && error.constructor===Error ? error.message : "Location unavailable.");
    } finally {setBusy(false)}
  }

  return <main data-theme={dark?"dark":"light"} className="relative isolate overflow-hidden" aria-label={appName}>
    <div className="absolute inset-0" ref={host}/>
    <Navigation save={openDrawer} ref={nav} engine={engine} clear={clear} home={()=>{
      clear();
      engine.current?.map.flyTo({center:initial,zoom:12.5,bearing:0,duration:1000});
    }}/>
    <div className="appearance flex gap-3">
      <button className="surface mode saved-trigger flex items-center gap-2" aria-label="Saved places" aria-haspopup="dialog" title="Saved places" onClick={()=>openDrawer(null)}><Bookmark/><span>Saved</span></button>
      <Account ref={account} camera={()=>{
        const map=engine.current?.map;
        return map?{zoom:map.getZoom(),bearing:map.getBearing()}:undefined;
      }} restore={view=>{
        pendingView.current={zoom:view.zoom,bearing:view.bearing};
        engine.current?.map.jumpTo(pendingView.current);
      }}/>
      <button className="surface mode flex items-center gap-2" onClick={()=>{
        if(!engine.current) return;
        engine.current.style(!dark);
        setDark(!dark);
      }} aria-label={dark?"Light map":"Dark map"}>{dark?<Sun/>:<Moon/>}<span>{dark?"Light map":"Dark map"}</span></button>
      {full!==null && <div className="surface"><Tool label={full?"Exit full screen":"Full screen"} action={()=>{
        (full?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>setNotice("Full screen unavailable."));
      }}>{full?<Minimize/>:<Maximize/>}</Tool></div>}
    </div>
    <div className="controls grid gap-3">
      <div className="surface"><Tool label="Reset north" action={()=>engine.current?.map.resetNorth()}>
        <svg ref={needle} viewBox="0 0 26 30" aria-hidden="true"><path d="M13 0 21 18 13 14 5 18Z" fill="#ef4053"/><path d="M13 30 21 18 13 14 5 18Z" fill="#8996ac"/></svg>
      </Tool></div>
      <div className="surface"><Tool label="Zoom in" action={()=>engine.current?.map.zoomIn()}><Plus/></Tool>
        <Tool label="Zoom out" action={()=>engine.current?.map.zoomOut()}><Minus/></Tool></div>
      <div className="surface"><Tool label="Locate me" accent action={()=>{if(!busy)dialog.current?.showModal()}}><LocateFixed/></Tool></div>
    </div>
    <button className="surface readout flex items-center gap-2" title="Select map center" aria-label={`Select map center ${format(center)}`} onClick={()=>nav.current?.pick(center)}>
      <Crosshair size={16}/>{format(center)}
    </button>
    <section className="messages grid gap-2" aria-live="polite">
      {status && <div className="surface message">{status}{status!=="Loading map…"&&<button onClick={()=>window.location.reload()}>Reload</button>}</div>}
      {(notice||busy) && <div className="surface message">
        {busy?"Finding your location…":notice}
        {!busy && <Tool label="Dismiss" action={clear}><X/></Tool>}
      </div>}
    </section>
    <footer><a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> <span>· Powered by <a href="https://www.geoapify.com/">Geoapify</a></span></footer>
    {drawer&&<Drawer stopLabel={drawer.stopLabel} selection={drawer.selection} close={closeDrawer} login={()=>{closeDrawer();account.current?.()}} session={watchSession} expired={clearPrivate} open={openFavorite}
      changed={(id,place)=>{
        if(!id)privateView.current=true;
        nav.current?.updateSaved(id,place);
      }}/>}
    <dialog ref={dialog} aria-labelledby="location-title">
      <LocateFixed size={30}/><h2 id="location-title">Use your location?</h2>
      <p>Show your position and accuracy once. The map starts at a preset region. Your position stays in this tab; OpenFreeMap receives tile requests for the area you view.</p>
      <div className="flex justify-end gap-3"><button onClick={()=>dialog.current?.close()}>Cancel</button><button className="accent" onClick={findMe}>Locate me</button></div>
    </dialog>
  </main>;
}
