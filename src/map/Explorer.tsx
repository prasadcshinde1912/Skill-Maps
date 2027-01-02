"use client";

import { LegalLinks } from "../app/LegalLinks";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Bookmark, Radar, UsersRound, Crosshair, LocateFixed, Maximize, Minus, Minimize, Moon, Plus, Shield, Sun, X } from "lucide-react";
import { appName, initial, type Point } from "./config";
import Live,{type Trip} from "./Live";
import { locate } from "./location";
import Navigation,{type Controls} from "./Navigation";
import Account from "../auth/Account";
import dynamic from "next/dynamic";
import type { Place } from "./navigation";
import type { Favorite } from "../saved/Drawer";
import { sessionEvent } from "../auth/sessionEvents";
import type { createMap } from "./engine";
import { saveSuggestions, subscribeSuggestions, suggestionsAllowed, suggestionsServerSnapshot } from "./suggestionPreference";

const Experts=dynamic(()=>import("../experts/Panel"),{ssr:false});
const Nearby=dynamic(()=>import("./Nearby"),{ssr:false});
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
  const privacy = useRef<HTMLDialogElement>(null);

  const [live,setLive]=useState<{trip?:Trip}|null>(null);
  const [proposal,propose]=useState<Trip|null>(null);
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const oneShot=useRef(0);
  const nav=useRef<Controls>(null);
  const subscribePreference=useCallback((update:()=>void)=>subscribeSuggestions(()=>{
    if(!suggestionsAllowed()) nav.current?.cancelSearch();
    update();
  }),[]);
  const suggestionsEnabled=useSyncExternalStore(subscribePreference,suggestionsAllowed,suggestionsServerSnapshot);
  const account=useRef<()=>void>(null);
  const trigger=useRef<HTMLElement|null>(null);
  const [drawer,setDrawer]=useState<{selection:Place|null;stopLabel:string}|null>(null);
  const [nearby,setNearby]=useState<{center:Point;pin:Place|null}|null>(null);
  const [experts,setExperts]=useState<typeof nearby>(null);
  const closeExperts=useCallback(()=>setExperts(null),[]);
  const closeNearby=useCallback(()=>setNearby(null),[]);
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
    setExperts(null);setNearby(null);setLive(null);propose(null);dialog.current?.close();
    oneShot.current++;setBusy(false);setNotice("");
    engine.current?.clearPosition();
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
    nav.current?.openPlace(place,direct,true);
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
  const [full,setFull] = useState<boolean|null>(null);

  function clear() {
    if(!live)engine.current?.clearPosition();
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
    const attempt=++oneShot.current;
    setBusy(true);
    nav.current?.reset();
    clear();
    try {
      const {coords}=await locate();
      if(!engine.current||attempt!==oneShot.current||document.hidden)return;
      if(Math.abs(coords.latitude)>85.051129) throw new Error("Outside this map’s latitude range.");
      engine.current?.position(coords);
      setNotice(`Device location · accurate to about ${Math.ceil(coords.accuracy)} m`);
    } catch(error) {
      if(attempt===oneShot.current)setNotice(error instanceof Error && error.constructor===Error ? error.message : "Location unavailable.");
    } finally {if(attempt===oneShot.current)setBusy(false)}
  }

  function changeSuggestions(enabled:boolean){
    saveSuggestions(enabled);
  }
  function clearLocation(){
    // Invalidate late one-shot fixes and unmount live/nearby/expert requests.
    // Do not modify saved Favorites or the user's browser permission grant.
    oneShot.current++;setBusy(false);setLive(null);propose(null);
    setNearby(null);setExperts(null);dialog.current?.close();
    nav.current?.reset();
    engine.current?.map.stop();
    engine.current?.clearPosition();
    engine.current?.route(null);engine.current?.pin(null);engine.current?.origin(null);
    engine.current?.map.jumpTo({center:initial,zoom:12.5,bearing:0});
    privateView.current=false;
    setNotice("Location and unsaved map selections cleared.");
    privacy.current?.close();
  }

  function begin(trip?:Trip){
    dialog.current?.close();propose(null);
    oneShot.current++;setBusy(false);setNotice("");
    engine.current?.clearPosition();
    if(trip){nav.current?.reset();engine.current?.route(null)}
    setLive({trip});
  }
  return <main data-theme={dark?"dark":"light"} className="relative isolate overflow-hidden" aria-label={appName}>
    <div className="absolute inset-0" ref={host}/>
    {live&&<Live key={live.trip?"guidance":"location"} engine={engine} trip={live.trip} stop={message=>{setLive(null);setNotice(message??"")}}/>}
    {!live?.trip&&<Navigation navigate={(destination,mode,optimization)=>{propose({destination,mode,optimization});dialog.current?.showModal()}} save={openDrawer} ref={nav} engine={engine} clear={clear} suggestionsEnabled={suggestionsEnabled} enableSuggestions={()=>changeSuggestions(true)} openPrivacy={()=>privacy.current?.showModal()} home={()=>{
      clear();
      engine.current?.map.flyTo({center:initial,zoom:12.5,bearing:0,duration:1000});
    }}/>}
    <div className="appearance flex gap-3">
      {!live?.trip&&<button className="surface mode saved-trigger flex items-center gap-2" aria-label="Saved places" aria-haspopup="dialog" title="Saved places" onClick={()=>openDrawer(null)}><Bookmark/><span>Saved</span></button>}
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
      <button className="surface mode privacy-trigger" aria-label="Map privacy controls" aria-haspopup="dialog" title="Privacy controls" onClick={()=>privacy.current?.showModal()}><Shield/></button>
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
      {!live&&<div className="surface"><Tool label="Locate me" accent action={()=>{if(!busy){propose(null);dialog.current?.showModal()}}}><LocateFixed/></Tool></div>}
    </div>
    {!live&&<div className="map-dock">
    <button className="surface readout flex items-center gap-2" title="Select map center" aria-label={`Select map center ${format(center)}`} onClick={()=>nav.current?.pick(center)}>
      <Crosshair size={16}/>{format(center)}
    </button>
    <button className="surface near-trigger" aria-haspopup="dialog" aria-label="Nearby places" title="Nearby places" onClick={()=>{
      if(engine.current)setNearby({center:engine.current.map.getCenter().wrap().toArray(),pin:nav.current?.destination??null});
      else setNotice("Map unavailable. Wait for the map to load.");
    }}><Radar size={20}/><span>Nearby</span></button>
    <button className="surface near-trigger expert-trigger" aria-haspopup="dialog" aria-label="Find nearby experts" title="Find nearby experts" onClick={()=>{
      if(engine.current)setExperts({center:engine.current.map.getCenter().wrap().toArray(),pin:nav.current?.destination??null});
      else setNotice("Map unavailable. Wait for the map to load.");
    }}><UsersRound size={20}/><span>Experts</span></button>
    </div>}
    {experts&&<Experts {...experts} engine={engine} close={closeExperts} directions={place=>nav.current?.openPlace(place,true)}/>}
    {nearby&&<Nearby {...nearby} close={closeNearby} open={(place,action)=>{
      nav.current?.openPlace(place,action==="directions");
      if(action==="save")openDrawer(place);
    }}/>}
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
    <dialog ref={privacy} className="map-privacy" aria-labelledby="map-privacy-title">
      <Shield size={30}/><h2 id="map-privacy-title">Map privacy controls</h2>
      <section>
        <label className="privacy-toggle">
          <span><strong>Automatic search suggestions</strong><small>Off until you enable it. When on, partial address text is sent to Geoapify while you type.</small></span>
          <input type="checkbox" checked={suggestionsEnabled} onChange={e=>changeSuggestions(e.target.checked)}/>
        </label>
        <p>Press Enter or Search to submit a place name. Coordinates and complete DIGIPINs are processed locally. Your choice is remembered in this browser when storage is available. You can turn it off at any time.</p>
      </section>
      <section>
        <h3>Device location</h3>
        <p>Stop GPS and clear the current position, unsaved search and route on this device. Saved places remain unchanged. Revoke the site’s location permission in browser settings to block future access.</p>
        <button className="privacy-clear" onClick={clearLocation}>Stop and clear location</button>
      </section>
      <p>Map tiles still load from OpenFreeMap. These controls cannot recall data already sent to a provider.</p>
      <LegalLinks/>
      <div className="flex justify-end"><button className="accent" onClick={()=>privacy.current?.close()}>Done</button></div>
    </dialog>
    <dialog ref={dialog} className="gps-consent" aria-labelledby="location-title" aria-describedby="location-use location-control" onCancel={()=>propose(null)}>
      <LocateFixed size={30}/><h2 id="location-title">{proposal?"Navigate from your location?":"Use your location?"}</h2>
      <p id="location-use">{proposal?<>Start {proposal.mode==="walk"?"walking":proposal.mode==="bicycle"?"cycling":"driving"} guidance to <strong>{proposal.destination.name}</strong>. Your current coordinates and destination go through SkillMap to Geoapify for a route and limited reroutes. Guidance recalculates from GPS using the chosen routing type. Path and comfort may change. Beta estimates exclude live traffic. Follow road signs and stay aware.</>:
      <>Check your position once or follow it live. Location alone sends no coordinates to Geoapify.</>}</p>
      <p id="location-control">OpenFreeMap sees the area you view. {proposal?"End navigation":"Stop"} or hide the tab to end live GPS. You can revoke access in browser settings. SkillMap keeps no movement history.</p>
      <LegalLinks />
      <div className="flex flex-wrap justify-end gap-2">
        <button onClick={()=>{dialog.current?.close();propose(null)}}>Cancel</button>
        {!proposal&&<button onClick={findMe}>Locate me</button>}
        <button className="accent" onClick={()=>begin(proposal??undefined)}>{proposal?"Start guidance":"Start live location"}</button>
      </div>
    </dialog>
  </main>;
}
