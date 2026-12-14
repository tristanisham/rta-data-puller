import { busHeading, nextReportedStop } from "./bus-direction.js";
import { findPlaces, nearbyStops, validPoint, clevelandDay } from "./nearby.js";
import { routeColor } from "./route-color.js";
import { currentSchedule } from "./live-schedule.js";
import { demoCoverage, demoFrame, demoRoutes } from "./fixture.js";

const $ = (id) => document.getElementById(id);
const themeButtons=[...$("theme").querySelectorAll("button")];
const themeKey="rta-map-theme";
function applyTheme(value) {
  const theme=["light","hybrid"].includes(value)?value:"dark";
  document.documentElement.dataset.theme=theme;
  for (const button of themeButtons) {
    button.setAttribute("aria-pressed",String(button.dataset.appearance===theme));
  }
}
try { applyTheme(localStorage.getItem(themeKey)); } catch { applyTheme("dark"); }
for (const button of themeButtons) button.addEventListener("click",()=>{
  const value=button.dataset.appearance;
  applyTheme(value);
  try { localStorage.setItem(themeKey,value); } catch {}
});
const busSymbol=$("bus-symbol").content.firstElementChild;
const directionSymbol=$("bus-direction-symbol").content.firstElementChild;
let indexedStops, stopsById;

const header=document.querySelector(".map-header");
if("ResizeObserver" in window) new ResizeObserver(()=>{
  document.documentElement.style.setProperty("--map-header-end",`${header.offsetTop+header.offsetHeight}px`);
}).observe(header);

const params=new URLSearchParams(location.search);
const lakeEnabled=import.meta.env.VITE_RTA_LAKETRAN==="true";
const lake=lakeEnabled&&params.get("agency")==="laketran";
if(lakeEnabled) {
  const picker=$("network-picker"), summary=picker.querySelector("summary");
  picker.hidden=false;
  if(import.meta.env.VITE_RTA_LAKETRAN_LIVE==="true") {
    $("laketran-description").textContent="Live vehicles when available and official Lake County schedules. No replay.";
  }
  if(lake) {
    $("selected-network").textContent="Laketran";
    $("cleveland-network").removeAttribute("aria-current");
    $("laketran-network").setAttribute("aria-current","page");
  }
  document.addEventListener("click",event=>{
    if(picker.open&&!picker.contains(event.target)) picker.open=false;
  });
  picker.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&picker.open) {
      event.preventDefault();
      picker.open=false;
      summary.focus();
    }
  });
}
if(lake) {
  $("network-name").textContent="Lake County Transit";
  $("cleveland-source").hidden=true;
  $("laketran-source").hidden=false;
}
const map = L.map("map", { zoomControl:false }).setView(lake?[41.665,-81.346]:[41.495,-81.680],12);
// Leaflet supplies the controls' accessible names and keyboard behavior.
const zoomIcon = (name) => `<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="/icons/lucide.svg#${name}"></use></svg>`;
L.control.zoom({position:"topright",zoomInText:zoomIcon("plus"),zoomOutText:zoomIcon("minus")}).addTo(map);
const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxNativeZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
});
const streetToggle = $("streets");
const setStreets = () => streetToggle.checked ? streets.addTo(map) : streets.remove();
streetToggle.addEventListener("change", setStreets);
setStreets();
const shapes = L.layerGroup().addTo(map), markers = L.layerGroup().addTo(map);
const names = { vehicles:"Vehicle positions", trips:"Trip updates", modifications:"Trip modifications", alerts:"Service alerts" };
const fmt = new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"medium"});
const step = 15_000;
const replayEnabled=import.meta.env.VITE_RTA_REPLAY==="true";
const replayMode=replayEnabled&&!lake&&params.get("mode")==="replay";
if(replayEnabled&&!lake) {
  const link=$("view-switch");
  link.hidden=false;
  if(replayMode) { link.href=location.pathname; link.textContent="Back to live map"; }
}
const relayURL = (() => {
  if(replayMode || (lake && import.meta.env.VITE_RTA_LAKETRAN_LIVE!=="true")) return null;
  try {
    const u=new URL(import.meta.env.VITE_RTA_LIVE_ENDPOINT);
    return u.protocol==="https:" && u.hostname.endsWith(".workers.dev") && !u.username && !u.password &&
      !u.port && u.pathname==="/api/live" && !u.search && !u.hash ? (lake?new URL("/api/live/laketran",u).href:u.href) : null;
  } catch { return null; }
})();
let demo = false, live = true, playing = false, bounds = {from:null,to:null}, cursor = Date.now(), chosen = null;
let point, picking=false, nearbyKey="", places;
const nearbyGroup=L.layerGroup().addTo(map);
if(matchMedia("(max-width:720px)").matches) $("routes-panel").open=false;
const emptySchedule = {routes:[],shapes:[]};
let activeFrame, routeData = emptySchedule, scheduleKey, activeRequest, playbackTimer;
let drawnLiveSchedule, drawnLiveRoute;
const set = (node,text) => { node.textContent = text; };
let nextRefreshAt;
const refreshCountdown=$("refresh-countdown"), refreshSeconds=$("refresh-seconds");
function updateRefreshCountdown() {
  const visible=nextRefreshAt!==undefined && $("mode").dataset.healthy==="true" && document.visibilityState==="visible";
  refreshCountdown.hidden=!visible;
  if(visible) {
    const value=`${Math.max(0,Math.ceil((nextRefreshAt-performance.now())/1000))}s`;
    if(refreshSeconds.textContent!==value) set(refreshSeconds,value);
  }
}
function setMode(label,healthy=false) {
  const status=$("mode"), copy=$("mode-label");
  status.dataset.healthy=String(healthy);
  if(copy.textContent!==label) set(copy,label);
  updateRefreshCountdown();
}
const el = (tag,value) => Object.assign(document.createElement(tag),{textContent:value});
const routeName = (id) => routeData.routes.find((r)=>r.id===id)?.label ?? id ?? "Route unavailable";
const localISO = (date) => new Date(date - new Date(date).getTimezoneOffset()*60_000).toISOString().slice(0,19);
const delayText = (v) => v == null ? "Delay unavailable" : v===0 ? "On time" : `${Math.abs(v) < 60 ? Math.abs(v)+" sec" : (Math.abs(v)/60).toFixed(1)+" min"} ${v>0?"late":"early"}`;
async function api(path, signal) {
  const r=await fetch(path,{signal});
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
function updateOptions(ids) {
  const previous=$("route").value, options=new Map(routeData.routes.map((r)=>[r.id,r.label]));
  for(const id of ids) if(id && !options.has(id)) options.set(id,id);
  if(previous && !options.has(previous)) options.set(previous,previous);
  const current=[...$("route").options];
  if(current.length===options.size+1 && [...options].every(([id,label],i)=>current[i+1].value===id&&current[i+1].text===label)) return;
  $("route").replaceChildren(new Option("All routes",""),...[...options].map(([id,label])=>new Option(label,id)));
  $("route").value=previous;
}
// GTFS Shape uses Google's 1e5 encoded polyline representation.
function polyline(text) {
  const pts=[];let i=0,lat=0,lon=0;
  const delta=()=>{let result=0,shift=0;for (;;) {
    const c=(text.charCodeAt(i++)||0)-63;
    if(c<0||c>63||shift>25)throw Error("bad polyline");
    result|=(c&31)<<shift;if(c<32)return result&1?~(result>>1):result>>1;shift+=5;
  }};
  try{while(i<text.length){lat+=delta();lon+=delta();if(Math.abs(lat)>9e6||Math.abs(lon)>18e6)return [];pts.push([lat/1e5,lon/1e5]);}}catch{return [];}
  return pts;
}
function renderShapes(route) {
  const swatch=$("route-swatch");
  swatch.hidden=!route;
  swatch.style.setProperty("--route-ink",routeColor(route));
  if(relayURL||lake) {
    if(drawnLiveSchedule===routeData&&drawnLiveRoute===route) return;
    drawnLiveSchedule=routeData;drawnLiveRoute=route;
  }
  shapes.clearLayers();
  if((relayURL||lake)&&!route) return;
  for(const s of routeData.shapes) {
    if (route && route!==s.route) continue;
    L.polyline(s.points,{color:routeColor(s.route),weight:route?5:3,opacity:.6,interactive:false}).addTo(shapes);
  }
}
function list(node, texts) {node.replaceChildren(...texts.map(t=>el("li",t)));}
function vehicleDetails(v,t,when) {
  const target=$("vehicle");
  if (!v) {set(target,chosen ? "This vehicle is not in the current frame." : "Select a vehicle marker or a vehicle from the list."); return;}
  const title = el("strong", `${v.label ?? v.id} · ${routeName(v.route)}`);
  const report = v.reportedAt ? `Last position at ${fmt.format(v.reportedAt)}${when-v.reportedAt>90_000?" (stale)":""}` : "Position report time unavailable";
  const predicted = nextReportedStop(t,when);
  target.replaceChildren(title,el("p",delayText(t?.delay ?? predicted?.delay)),el("p",report));
  if (typeof v.speed==="number" && Number.isFinite(v.speed)) target.append(el("p",`Speed ${Math.round(v.speed*2.23694)} mph`));
  if (predicted) target.append(el("p",`Next reported stop ${predicted.id ?? predicted.sequence}: ${fmt.format(predicted.at)}`));
}
function render(frame) {
  activeFrame=frame;
  showNearby();
  const route=$("route").value, f=frame.feeds, vehicles=f.vehicles.records.filter((v)=>!route||v.route===route);
  if(!demo&&live) {
    const available=f.vehicles.state==="available"&&f.vehicles.records.length>0;
    setMode(available?"LIVE · latest reports":f.vehicles.records.length?"LIVE · freshness unverified":"LIVE · no fresh positions",available);
  }
  updateOptions([...f.vehicles.records,...f.trips.records].map(v=>v.route));
  renderShapes(route);
  const visibleTrips = new Set(vehicles.map(v=>v.trip));
  for (const mod of f.modifications.records) for (const d of (mod.detours??[])) {
    if (!d.trips.some(t=>visibleTrips.has(t))) continue;
    const points=polyline(d.polyline);
    if(points.length>1) L.polyline(points,{color:"#a54d1b",dashArray:"6 6",weight:4,interactive:false}).addTo(shapes);
  }
  const byTrip=new Map(), seen=new Set();
  for (const t of f.trips.records) {
    const key=JSON.stringify([t.trip,t.startDate??null,t.vehicle??null]);
    if (byTrip.has(key)) seen.add(key);
    byTrip.set(key,t);
  }
  const tripFor = (v) => {
    if(!v.trip) return null;
    for(const key of [JSON.stringify([v.trip,v.startDate??null,v.id]),JSON.stringify([v.trip,v.startDate??null,null])]) {
      const t=byTrip.get(key);
      if (t && !seen.has(key) && (!t.reportedAt || frame.at-t.reportedAt<=90_000)) return t;
    }
    return null;
  };
  if (!stopsById || indexedStops!==routeData.stops) {
    indexedStops=routeData.stops;
    stopsById=new Map((indexedStops??[]).map(stop=>[stop.id,stop]));
  }
  markers.clearLayers();
  const oldFocus=document.activeElement?.dataset?.vehicle;
  const buttons=vehicles.map((v)=>{
    const t=tripFor(v), d=t?.delay;
    const isSelected=chosen===v.id;
    const click=()=>{chosen=v.id;render(activeFrame);};
    const marker=L.marker([v.lat,v.lon],{zIndexOffset:isSelected?1000:0,icon:L.divIcon({html:busSymbol.cloneNode(true),className:`vehicle-marker ${d==null?"unknown":d>=60?"late":""} ${isSelected?"selected":""}`,iconSize:[23,23]}),title:`${v.label??v.id} · ${routeName(v.route)}`}).addTo(markers).on("click",click);
    const color=routeColor(v.route);
    const markerNode=marker.getElement();
    markerNode?.style.setProperty("--route-ink",color);
    const stopId=nextReportedStop(t,frame.at)?.id;
    const heading=busHeading(v,stopId==null?null:stopsById.get(stopId));
    if(markerNode && heading!==null) {
      const arrow=directionSymbol.cloneNode(true);
      arrow.style.setProperty("--bus-heading",`${heading}deg`);
      markerNode.append(arrow);
    }
    markerNode?.setAttribute("aria-label", `${v.label??v.id}, ${routeName(v.route)}, ${delayText(d)}`);
    const button=el("button",`${v.label??v.id} · ${routeName(v.route)}`);
    const chip=el("span","");
    chip.className="route-swatch";chip.setAttribute("aria-hidden","true");chip.style.setProperty("--route-ink",color);
    button.prepend(chip);button.classList.add("vehicle-button");
    button.title=delayText(d);button.dataset.vehicle=v.id;button.addEventListener("click",click);
    const item=el("li",""); item.append(button); return item;
  });
  $("vehicle-list").replaceChildren(...buttons);
  if(oldFocus) buttons.find(li=>li.firstElementChild.dataset.vehicle===oldFocus)?.firstElementChild.focus();
  const current=vehicles.find(v=>v.id===chosen);
  vehicleDetails(current,current?tripFor(current):null,frame.at);
  set($("count"),`${vehicles.length} vehicles in view`);
  list($("status"),Object.entries(f).map(([k,v])=>`${names[k]} · ${v.provider} · ${v.state}${v.observedAt?` · fetched ${fmt.format(v.observedAt)}`:""}${v.producerAt?` · source ${fmt.format(v.producerAt)}`:""}`));
  const trips=new Set(vehicles.map(v=>v.trip));
  const notices=f.alerts.records.filter(a=>(!route||!a.routes.length||a.routes.includes(route))&&(!a.periods.length||a.periods.some(p=>(p.start===null||p.start<=frame.at)&&(p.end===null||p.end>frame.at))));
  const mods=f.modifications.records.filter(m=>!route||m.trips.some(t=>trips.has(t)));
  const changes=[...notices.map(a=>[a.title??"Service alert",a.description]),...mods.map(m=>["Trip modification",`${m.trips.length} trips · ${m.changes.length} changes${m.dates?.length?` · ${m.dates.slice(0,8).join(", ")}`:""}`])];
  $("changes").replaceChildren(...(changes.length?changes.map(([h,b])=>{const e=el("div","");e.className="change";e.append(el("strong",h));if(b)e.append(el("p",b));return e;}):[el("p","No changes in this view.")]));
}
function showNearby(force=false) {
  if(!point) return;
  const at=activeFrame?.at??cursor;
  const key=JSON.stringify([point.lat,point.lon,scheduleKey,clevelandDay(at),routeData.stops?.length]);
  if(!force&&nearbyKey===key) return;
  nearbyKey=key;
  const results=nearbyStops(routeData,point,at);
  const list=$("nearby-results");
  list.replaceChildren();
  nearbyGroup.clearLayers();
  set($("nearby-status"), !routeData.stops?.length ? "No stop index is loaded for this view." :
    !results.length ? "No scheduled stops within 10 km of that point." :
    `${results.length} nearby stops · straight-line distance · scheduled for this date`);
  for(const stop of results) {
    const row=el("li","");
    const button=el("button",`${stop.name} · ${stop.distance<1000?Math.round(stop.distance)+" m":(stop.distance/1000).toFixed(1)+" km"}`);
    button.type="button";
    const select=()=>map.setView([stop.lat,stop.lon],Math.max(map.getZoom(),15));
    button.addEventListener("click",select);
    row.append(button, el("p",stop.lines.map(l=>[routeName(l.route),l.headsign].filter(Boolean).join(" → ")).join(" · ")));
    list.append(row);
    L.circleMarker([stop.lat,stop.lon],{color:"#235d99",fillOpacity:.85,radius:5}).addTo(nearbyGroup).on("click",select);
  }
}
function setPoint(p) {
  if(!validPoint(p)) return;
  point=p;
  $("routes-panel").open=true;
  showNearby(true);
}
function togglePick(force) {
  picking=force??!picking;
  $("pick-point").setAttribute("aria-pressed",String(picking));
  $("map").classList.toggle("picking",picking);
  if(picking) {
    set($("nearby-status"),"Tap the map to find nearby stops. Press Escape to cancel.");
    if(matchMedia("(max-width:720px)").matches) $("routes-panel").open=false;
    $("map").focus();
  } else if(point) showNearby(true);
  else set($("nearby-status"),"Search, use your location, or pick a point on the map.");
}
$("pick-point").addEventListener("click",()=>togglePick());
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&picking) {togglePick(false);$("routes-panel").open=true;$("pick-point").focus();}});
map.on("click",e=>{if(picking) {togglePick(false);setPoint({lat:e.latlng.lat,lon:e.latlng.lng});}});
$("locate").addEventListener("click",()=>{
  $("routes-panel").open=true;
  if(!navigator.geolocation){set($("nearby-status"),"Location unavailable. Try search or pick a point on the map.");return;}
  const button=$("locate"); button.disabled=true;
  set($("nearby-status"),"Waiting for location permission…");
  navigator.geolocation.getCurrentPosition(p=>{
    button.disabled=false;
    setPoint({lat:p.coords.latitude,lon:p.coords.longitude});
  },()=>{
    button.disabled=false;
    set($("nearby-status"),"Couldn't use your location. Try search or pick a point on the map.");
  },{enableHighAccuracy:false,timeout:8000,maximumAge:60000});
});
$("place-search").addEventListener("submit",async e=>{
  e.preventDefault(); $("routes-panel").open=true;
  // The address is matched locally. It is never in a URL, request body, or log.
  const term=$("place").value.trim();
  const button=e.currentTarget.querySelector("button");
  button.disabled=true;
  try {
    places??=await api("/address-index.json").then(v=>Array.isArray(v)?v:[]).catch(()=>[]);
    const matches=findPlaces([...(routeData.stops??[]),...places],term);
    if(matches.length===1) return setPoint(matches[0]);
    const list=$("nearby-results"); list.replaceChildren();
    set($("nearby-status"),matches.length?"Choose a matching place.":!places.length?
      "No matching stop. No address index is loaded yet; try location or pick a point.":"No matching address or stop.");
    for(const place of matches) {
      const row=el("li",""), pick=el("button",place.name);
      pick.addEventListener("click",()=>setPoint(place));row.append(pick);list.append(row);
    }
  }finally{button.disabled=false;}
});
function controls() {
  const history=bounds.from!==null;
  $("scrub").disabled=!history;
  if(history){$("scrub").min=String(bounds.from);$("scrub").max=String(bounds.to);$("scrub").step="any";$("scrub").value=String(cursor);}
  for(const button of document.querySelectorAll("[data-history]")) button.disabled=!history;
  if(demo) setMode("DEMO · synthetic");
  else if(!live) setMode("REPLAY · archived reports");
  else if(!activeFrame) setMode("Connecting…");
  set($("time"),fmt.format(cursor));
  const playButton=$("play"),playLabel=playing?"Pause":"Play";
  playButton.dataset.playing=String(playing);
  playButton.setAttribute("aria-label",playLabel);
  playButton.title=playLabel;
  $("live").disabled=demo||lake||Boolean(relayURL);
}
async function frame(force=false) {
  controls();
  const t=live?null:Math.max(bounds.from??0,cursor===bounds.to?cursor:Math.floor(cursor/step)*step);
  const key=clevelandDay(t??Date.now());
  activeRequest?.abort();
  const request=new AbortController(); activeRequest=request;
  try{
    if (demo) return render(demoFrame(t??demoCoverage.to));
    if (scheduleKey!==key) {
      routeData=await api("/api/routes"+(t===null?"":`?at=${t}`),request.signal);
      scheduleKey=key;
    }
    if(!force&&t!==null&&activeFrame?.at===t) return;
    const data=await api("/api/frame"+(t===null?"":`?at=${t}`),request.signal);
    if(activeRequest===request){if(live){cursor=data.at;controls();}render(data);}
  }catch(e){if(!request.signal.aborted){if(live) setMode("LIVE · unavailable");markers.clearLayers();set($("count"),"Frame unavailable");list($("status"),["No verified data for this view."]);set($("changes"),"No data available.");vehicleDetails(null,null,cursor);}}
}
function seek(time) {
  if(bounds.from===null||!Number.isFinite(time)) return;
  live=false;cursor=Math.max(bounds.from,Math.min(bounds.to,time));void frame();
}
function stop(){playing=false;clearInterval(playbackTimer);controls();}
$("route").addEventListener("change",()=>activeFrame?render(activeFrame):renderShapes($("route").value));
$("scrub").addEventListener("input",()=>{stop();seek(Number($("scrub").value));});
$("scrub").addEventListener("keydown",(e)=>{
  const target={Home:bounds.from,End:bounds.to,ArrowLeft:cursor-step,ArrowDown:cursor-step,ArrowRight:cursor+step,ArrowUp:cursor+step,PageDown:cursor-60_000,PageUp:cursor+60_000}[e.key];
  if(target==null)return;
  e.preventDefault();stop();seek(target);
});

$("back").addEventListener("click",()=>{stop();seek(cursor-60_000);});
$("forward").addEventListener("click",()=>{stop();seek(cursor+60_000);});
$("jump").addEventListener("focus",()=>{if(!$("jump").value)$("jump").value=localISO(cursor);});
$("jump-form").addEventListener("submit",(e)=>{e.preventDefault();stop();seek(new Date($("jump").value).getTime());});
$("play").addEventListener("click",()=>{
  if(playing){stop();return;} if(bounds.from===null)return;
  if(cursor>=bounds.to) cursor=bounds.from;
  live=false;playing=true;let last=performance.now();controls();
  playbackTimer=setInterval(()=>{const now=performance.now();const old=cursor;const next=Math.min(bounds.to,cursor+(now-last)*Number($("speed").value));last=now;
    if(Math.floor(old/step)!==Math.floor(next/step)||next===bounds.to)seek(next);else{cursor=next;controls();}
    if(cursor>=bounds.to)stop();
  },500);
});
$("live").addEventListener("click",()=>{if(replayMode){location.assign(location.pathname);return;}stop();live=true;cursor=Date.now();void frame(true);});
if(relayURL||lake) {
  document.body.classList.add("live-only");
  let busy=false, staticSchedule;
  const applySchedule=(at)=>{
    const next=currentSchedule(staticSchedule,at)??emptySchedule;
    if(next===routeData) return false;
    routeData=next;
    scheduleKey=next.serviceFrom;
    return true;
  };
  void api(lake?"/laketran-schedule.json":"/live-schedule.json",AbortSignal.timeout(10_000)).then(data=>{
    staticSchedule=data;
    if(!applySchedule(activeFrame?.at??cursor)) {
      if(lake&&!relayURL) set($("count"),"No current schedule");
      return;
    }
    if(activeFrame) render(activeFrame);
    else { updateOptions([]);renderShapes($("route").value);showNearby(true); }
  }).catch(()=>{
    if(lake&&!relayURL) set($("count"),"Schedule unavailable");
  });
  const refresh=async()=>{
    if(busy||document.visibilityState!=="visible") return;
    busy=true;
    try {
      const data=await api(relayURL,AbortSignal.timeout(10_000));
      cursor=data.at;applySchedule(cursor);controls();render(data);
    }catch{
      activeFrame=undefined;
      markers.clearLayers(); $("vehicle-list").replaceChildren(); set($("count"),"Live feed unavailable"); setMode("LIVE · unavailable");
      list($("status"),["Waiting for the next live update."]); set($("changes"),"No live changes available.");
      vehicleDetails(null,null,cursor);
    }finally{busy=false;}
  };
  controls();
  if(relayURL) {
    let refreshTimer, countdownTimer;
    const tick=()=>{
      nextRefreshAt=performance.now()+step;
      refreshTimer=setTimeout(tick,step);
      updateRefreshCountdown();
      void refresh();
    };
    const syncLiveRefresh=()=>{
      clearTimeout(refreshTimer);
      clearInterval(countdownTimer);
      if(document.visibilityState==="visible") {
        tick();
        countdownTimer=setInterval(updateRefreshCountdown,1000);
      } else {
        nextRefreshAt=undefined;
        updateRefreshCountdown();
      }
    };
    document.addEventListener("visibilitychange",syncLiveRefresh);
    syncLiveRefresh();
  } else {
    setMode("SCHEDULE ONLY");
    set($("count"),"Scheduled routes and stops");
    list($("status"),["No live Laketran feed is enabled."]);
    set($("changes"),"Service alerts are not enabled for this view.");
  }
} else if(replayMode) {
  live=false;
  try {
    bounds=await api("/api/coverage");
    if(bounds.to===null) throw Error("not_ready");
    cursor=bounds.to;
    await frame(true);
  } catch {
    controls();
    setMode("REPLAY · unavailable");
    set($("count"),"No saved trips yet");
  }
} else {
  try { bounds=await api("/api/coverage"); }
  catch(e) { if(e.message==="503"){demo=true;live=false;bounds=demoCoverage;cursor=bounds.from;routeData=demoRoutes;} }
  await frame(true);
  setInterval(async()=>{if(!demo&&live&&document.visibilityState==="visible"){try{bounds=await api("/api/coverage");}catch{} await frame(true);}},15_000);
}
