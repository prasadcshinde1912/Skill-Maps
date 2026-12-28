"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Crosshair, LocateFixed, MapPin, MapPinned, Maximize, Minus, Minimize, Moon, Plus, Search, Sun, X } from "lucide-react";
import { appName, coordinates, initial, type Point } from "./config";
import { locate } from "./location";
import Account from "../auth/Account";
import type { createMap } from "./engine";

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
  const input = useRef<HTMLInputElement>(null);
  const needle = useRef<SVGSVGElement>(null);
  const [dark,setDark] = useState(false);
  const [center,setCenter] = useState(initial);
  const [selected,setSelected] = useState<Point|null>(null);
  const [status,setStatus] = useState("Loading map…");
  const [notice,setNotice] = useState("");
  const [full,setFull] = useState<boolean|null>(null);
  const [busy,setBusy] = useState(false);

  function select(point:Point|null, focus=false) {
    engine.current?.clearPosition();
    engine.current?.pin(point,focus);
    setSelected(point);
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
        move:setCenter, status:setStatus, select,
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
    select(null);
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
    <header className="surface bar flex items-center">
      <button className="brand flex items-center" aria-label={`${appName} · Return to starting region`} title="Return to starting region" onClick={()=>{
        select(null);
        engine.current?.map.flyTo({center:initial,zoom:12.5,bearing:0,duration:1000});
      }}><MapPinned size={27} strokeWidth={2.3}/><span>{appName}</span></button>
      <form className="flex flex-1 items-center min-w-0" onSubmit={event=>{
        event.preventDefault();
        const point=coordinates(input.current?.value || "");
        if(!point) return setNotice("Enter latitude, longitude (±85.051129°, ±180°). Example: 18.5204, 73.8567");
        select(point,true);
        input.current?.blur();
      }}>
        <Search size={19} className="muted shrink-0"/>
        <input ref={input} aria-label="Latitude, longitude" placeholder="Go to coordinates" autoComplete="off" maxLength={45} className="flex-1 min-w-0" />
        <button aria-label="Go to coordinates" className="go grid place-items-center"><ArrowRight size={21}/></button>
      </form>
    </header>
    <div className="appearance flex gap-3">
      <Account camera={()=>{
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
    <button className="surface readout flex items-center gap-2" title="Select map center" aria-label={`Select map center ${format(center)}`} onClick={()=>select(center)}>
      <Crosshair size={16}/>{format(center)}
    </button>
    <section className="messages grid gap-2" aria-live="polite">
      {status && <div className="surface message">{status}{status!=="Loading map…"&&<button onClick={()=>window.location.reload()}>Reload</button>}</div>}
      {(notice||busy||selected) && <div className="surface message">
        {busy?"Finding your location…":notice|| (selected && <><MapPin size={22}/><div><strong>Selected point</strong><br/>{format(selected)}</div></>)}
        {!busy && <Tool label="Dismiss" action={()=>select(null)}><X/></Tool>}
      </div>}
    </section>
    <footer><a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></footer>
    <dialog ref={dialog} aria-labelledby="location-title">
      <LocateFixed size={30}/><h2 id="location-title">Use your location?</h2>
      <p>Show your position and accuracy once. The map starts at a preset region. Your position stays in this tab; OpenFreeMap receives tile requests for the area you view.</p>
      <div className="flex justify-end gap-3"><button onClick={()=>dialog.current?.close()}>Cancel</button><button className="accent" onClick={findMe}>Locate me</button></div>
    </dialog>
  </main>;
}
