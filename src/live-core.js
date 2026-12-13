import { FEEDS, boundedBody, decode, retryAt, sourceURL } from "./feeds.js";

const PERIOD = 15_000, MAX_AGE = 90_000, TIMEOUT = 8_000;
const clevelandFeeds = ["vehicles", "trips"];
// Laketran's own developer page links this public, HTTP-only publisher.
const lakeSources = {
  vehicles: "http://40.87.96.49/GTFS_VehiclePositions.pb",
  trips: "http://40.87.96.49/GTFS_TripUpdates.pb",
  alerts: "http://40.87.96.49/GTFS_ServiceAlerts.pb",
};
const lakeFeeds = Object.keys(lakeSources);

export function liveCollector({state, env, agency="cleveland", upstream=(url,options)=>globalThis.fetch(url.href,options), now=Date.now}) {
  if (agency!=="cleveland" && agency!=="laketran") throw Error("unknown_agency");
  const lake=agency==="laketran", liveFeeds=lake?lakeFeeds:clevelandFeeds;
  const recent = new Map();
  let inFlight;
  async function pull(feed) {
    const spec = FEEDS[feed], started = now();
    const period=lake?(feed==="alerts"?180_000:60_000):PERIOD;
    const key = "next:" + feed, saved = await state.get(key);
    if ((lake ? env.LAKETRAN_HTTP_ENABLED!=="true" : !env[spec.token]) || (saved?.at ?? 0) > started) return;
    // Persist only the next allowed attempt so restarts cannot multiply upstream calls.
    await state.put(key,{at:started+period,failures:saved?.failures??0});
    let status=0, requestedRetry=null;
    try {
      const url = lake ? new URL(lakeSources[feed]) : sourceURL(feed,env[spec.token]);
      const res=await upstream(url,{redirect:"manual",signal:AbortSignal.timeout(TIMEOUT),headers:{
        "User-Agent":"RTA-Replay-Map/1.0 (+https://rta.tristanisham.com)",Accept:"application/x-protobuf, application/octet-stream",
      }});
      status=res.status;
      if(!res.ok){
        requestedRetry=retryAt(res.headers.get("Retry-After"),started);
        await res.body?.cancel().catch(()=>{});
        throw Error("feed_status");
      }
      const payload=decode(feed,await boundedBody(res,lake?512*1024:undefined));
      if(lake && (payload.producerAt===null || payload.producerAt>now()+10_000)) throw Error("invalid_producer_time");
      const records=lake&&feed==="vehicles" ? payload.display.filter(v=>
        v.lat>=41.25 && v.lat<=42.00 && v.lon>=-82.05 && v.lon<=-80.80 &&
        (v.reportedAt===null || v.reportedAt<=now()+10_000 && v.reportedAt>=now()-MAX_AGE)) : payload.display;
      recent.set(feed,{observedAt:now(),producerAt:payload.producerAt,records});
      if(saved?.failures) await state.put(key,{at:started+period,failures:0});
    }catch{
      const failures=(saved?.failures??0)+1;
      const delay=status===401||status===403?86_400_000:Math.min(1_800_000, Math.max(status===429?60_000:period, period*2**Math.min(failures,7)));
      await state.put(key,{at:Math.max(started+delay,requestedRetry??0),failures});
    }
  }
  return async () => {
    if(!inFlight) inFlight=Promise.all(liveFeeds.map(pull)).finally(()=>{inFlight=null;});
    await inFlight;
    const at=now();
    const feeds=Object.fromEntries(Object.entries(FEEDS).map(([name,spec])=>{
      const snapshot=recent.get(name);
      const observedAt=snapshot?.observedAt??null,producerAt=snapshot?.producerAt??null;
      const maxAge=lake&&name==="alerts"?360_000:MAX_AGE;
      const stale=!!snapshot && (at-observedAt>maxAge || (producerAt!==null && at-producerAt>maxAge));
      const state=!liveFeeds.includes(name)?"not-collected":!snapshot?"missing":stale?"stale":producerAt===null?"freshness-unverified":"available";
      return [name,{provider:lake?"Laketran":spec.provider,state,observedAt,producerAt,records:snapshot&&!stale?snapshot.records:[]}];
    }));
    const visible=new Set(feeds.vehicles.records.map(v=>v.trip).filter(Boolean));
    feeds.trips.records=feeds.trips.records.filter(t=>visible.has(t.trip)).map(t=>({
      ...t,stops:t.stops.filter(s=>s.at!==null&&s.at>=at&&s.relationship!==1&&s.relationship!==2).slice(0,1),
    }));
    return {at,feeds};
  };
}
