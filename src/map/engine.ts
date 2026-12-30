import type {Route} from "./navigation";
import { LngLatBounds, type GeoJSONSource, Map, Marker, ScaleControl, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import { initial, styles, renderPixelRatio, tileCacheZoomLevels, type Point } from "./config";

export function flat(_: unknown, style: StyleSpecification): StyleSpecification {
  delete style.terrain;
  style.projection = {type:"mercator"};
  style.layers = style.layers.filter(layer => layer.type !== "fill-extrusion");
  return style;
}

function night(previous:unknown, style:StyleSpecification) {
  if (!styles.dark.endsWith("/dark")) return flat(previous,style);
  // Raise label and road contrast on OpenFreeMap's monochrome dark style.
  for (const layer of style.layers) {
    if (layer.type==="symbol" && layer.layout?.["text-field"]) {
      layer.paint={...layer.paint,"text-color":"#d9e4fb","text-halo-color":"#101729","text-halo-width":1.5};
    }
    if (layer.type==="line" && /^highway_.*(inner|minor|path)$/.test(layer.id)) {
      layer.paint={...layer.paint,"line-color":layer.id.endsWith("inner")?"#849bd1":"#475572"};
    }
    if (layer.type==="fill" && layer.id==="water") layer.paint={...layer.paint,"fill-color":"#103b60"};
  }
  return flat(previous,style);
}

type Events = {
  move: (p: Point) => void;
  rotate: (angle: number) => void;
  status: (message: string) => void;
  select: (p: Point) => void;
};

export function createMap(container: HTMLElement, dark: boolean, events: Events) {
  setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
  const map = new Map({
    container, center:initial, zoom:12.5, maxZoom:20, maxPitch:0, touchPitch:false,
    pitchWithRotate:false, rollEnabled:false, style:dark ? styles.dark : styles.standard,
    pixelRatio:renderPixelRatio(window.devicePixelRatio), maxTileCacheSize:96, maxTileCacheZoomLevels:tileCacheZoomLevels,
    transformStyle:dark ? night : flat, attributionControl:false,
  });
  map.addControl(new ScaleControl({maxWidth:96}),"bottom-left");
  const observer = new ResizeObserver(()=>map.resize());
  observer.observe(container);
  const selection = new Marker({color:"#2455ed"});
  const start = new Marker({color:"#07856f"});
  let route:Pick<Route,"geometry">|null=null;
  let ready=false;
  function draw(){
    if(!ready) return;
    const id="skillmap-route";
    const source=map.getSource<GeoJSONSource>(id);
    if(!route && !source) return;
    const data=route?.geometry ?? {type:"FeatureCollection" as const,features:[]};
    if(source){source.setData(data);return}
    map.addSource(id,{type:"geojson",data});
    for(const [name,color,width] of [["edge","#ffffff",9],["path","#2854ea",5]] as const){
      map.addLayer({id:id+name,type:"line",source:id,layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":color,"line-width":width}});
    }
  }
  map.on("style.load",()=>{ready=true;draw()});
  const dot = document.createElement("div");
  dot.className = "position";
  dot.setAttribute("aria-label","Device location");
  const device = new Marker({element:dot,rotationAlignment:"map"});
  let positioned=false;
  let fix: GeolocationCoordinates | undefined;
  function radius() {
    if (!fix) return;
    const metresPerPixel = 40075016.686 * Math.cos(fix.latitude*Math.PI/180) / (512*2**map.getZoom());
    dot.style.setProperty("--diameter", `${2*fix.accuracy/metresPerPixel}px`);
  }
  map.on("zoom",radius);
  map.on("moveend", ()=> events.move(map.getCenter().wrap().toArray()));
  map.on("rotate", ()=>events.rotate(-map.getBearing()));
  let currentDark=dark;
  let styleTimer: ReturnType<typeof setTimeout>;
  let failed=false;
  map.on("error", ()=>{
    failed=true;
    events.status("Some map data could not load.");
  });
  map.on("webglcontextlost", ()=>events.status("Graphics interrupted. Waiting for recovery."));
  map.on("webglcontextrestored", ()=>events.status(""));
  map.on("idle", ()=>{
    clearTimeout(styleTimer);
    if(!failed && navigator.onLine) events.status("");
  });
  function style(next=currentDark) {
    currentDark=next;
    failed=false;
    events.status("Loading map…");
    clearTimeout(styleTimer);
    styleTimer=setTimeout(()=>events.status("Map loading timed out."),25000);
    ready=false;
    map.setStyle(next ? styles.dark : styles.standard,{diff:false, transformStyle:next ? night : flat});
  }
  let timer: ReturnType<typeof setTimeout>;
  let viewingVenues=false;
  map.on("click", ({lngLat})=>{
    if(viewingVenues)return;
    clearTimeout(timer);
    timer=setTimeout(()=>events.select(lngLat.wrap().toArray()),300);
  });
  map.on("dblclick",()=>clearTimeout(timer));
  map.on("contextmenu",({lngLat})=>{if(!viewingVenues)events.select(lngLat.wrap().toArray())});
  function fly(center:Point) {
    map.flyTo({center,zoom:Math.max(15,map.getZoom()), duration:900});
  }
  return {
    map,
    style,
    meetingPoints(venues:{venue:string;point:Point}[], choose:(index:number)=>void){
      clearTimeout(timer);
      viewingVenues=true;
      const bounds=new LngLatBounds();
      const markers=venues.map(({venue,point},i)=>{
        const element=document.createElement("button");
        element.className="meeting-marker";
        element.textContent=String(i+1);
        element.setAttribute("aria-label","Experts at "+venue);
        element.onclick=e=>{e.stopPropagation();choose(i)};
        const position:[number,number]=[point[0]+360*Math.round((venues[0].point[0]-point[0])/360),point[1]];
        bounds.extend(position);
        const marker=new Marker({element}).setLngLat(position).addTo(map);
        element.setAttribute("role","button");
        return marker;
      });
      map.fitBounds(bounds,{padding:{left:40,right:42,top:84,bottom:86},maxZoom:15,duration:500});
      return ()=>{viewingVenues=false;map.stop();for(const marker of markers)marker.remove()};
    },
    origin(point:Point|null){
      if(point) start.setLngLat(point).addTo(map);
      else start.remove();
    },
    route(next:Pick<Route,"geometry">|null,fit=true){
      route=next;
      draw();
      if(!next||!fit)return;
      const bounds=new LngLatBounds();
      for(const line of next.geometry.coordinates) for(const p of line) bounds.extend(p);
      const panel=container.parentElement?.querySelector(".planner")?.getBoundingClientRect();
      const wide=container.clientWidth>(panel?.right??440)+200;
      const padding={
        top:wide?100:Math.min((panel?.bottom??250)+48,container.clientHeight-125),
        bottom:86,right:82,left:wide?(panel?.right??440)+40:40
      };
      map.fitBounds(bounds,{padding,maxZoom:16,duration:850});
    },
    clearPosition() {
      fix=undefined;
      positioned=false;
      dot.classList.remove("heading");
      device.remove();
      device.setRotation(0).setLngLat(initial);
    },
    pin(p:Point|null, focus=false) {
      if(!p) return selection.remove();
      selection.setLngLat(p).addTo(map);
      if(focus) fly(p);
    },
    follow(first=false,guiding=false){
      if(!fix)return;
      const portrait=container.clientHeight>=container.clientWidth;
      const offset:Point=portrait?[0,guiding?Math.min(105,container.clientHeight*.17):-45]
        :guiding&&container.clientWidth<900?[container.clientWidth*.18,0]:[0,0];
      map.easeTo({center:[fix.longitude,fix.latitude],offset,zoom:first?Math.max(16,map.getZoom()):map.getZoom(),duration:400});
    },
    position(coords:GeolocationCoordinates,once=true) {
      fix=coords;
      const point:Point=[coords.longitude,coords.latitude];
      const heading=coords.heading;
      const valid=heading!==null && Number.isFinite(heading) && heading>=0 && heading<360 && coords.speed!==0;
      dot.classList.toggle("heading",valid);
      device.setRotation(valid?heading:0);
      device.setLngLat(point);
      if(!positioned){device.addTo(map);positioned=true}
      radius();
      if(once)fly(point);
    },
    destroy() {
      clearTimeout(timer);
      clearTimeout(styleTimer);
      observer.disconnect();
      start.remove();
      selection.remove();
      device.remove();
      map.remove();
    },
  };
}
