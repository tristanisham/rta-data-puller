import { FEEDS, boundedBody, decode, retryAt, sourceURL } from "./feeds.js";

const PERIOD = 15_000, MAX_AGE = 90_000, TIMEOUT = 8_000;
const liveFeeds = ["vehicles", "trips"];

export function liveCollector({state, env, upstream=(url,options)=>globalThis.fetch(url.href,options), now=Date.now}) {
  const recent = new Map();
  let inFlight;
  async function pull(feed) {
    const spec = FEEDS[feed], started = now();
    const key = "next:" + feed, saved = await state.get(key);
    if (!env[spec.token] || (saved?.at ?? 0) > started) return;
    // Persist only the next allowed attempt so restarts cannot multiply upstream calls.
    await state.put(key,{at:started+PERIOD,failures:saved?.failures??0});
    let status=0, requestedRetry=null;
    try {
      const url = sourceURL(feed,env[spec.token]);
      const res=await upstream(url,{redirect:"manual",signal:AbortSignal.timeout(TIMEOUT),headers:{
        "User-Agent":"RTA-Replay-Map/1.0 (+https://rta.tristanisham.com)",Accept:"application/x-protobuf, application/octet-stream",
      }});
      status=res.status;
      if(!res.ok){
        requestedRetry=retryAt(res.headers.get("Retry-After"),started);
        await res.body?.cancel().catch(()=>{});
        throw Error("feed_status");
      }
      const payload=decode(feed,await boundedBody(res));
      recent.set(feed,{provider:spec.provider,observedAt:now(),producerAt:payload.producerAt,records:payload.display});
      if(saved?.failures) await state.put(key,{at:started+PERIOD,failures:0});
    }catch{
      const failures=(saved?.failures??0)+1;
      const delay=status===401||status===403?86_400_000:Math.min(1_800_000, Math.max(status===429?60_000:PERIOD, PERIOD*2**Math.min(failures,7)));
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
      const stale=!!snapshot && (at-observedAt>MAX_AGE || (producerAt!==null && at-producerAt>MAX_AGE));
      const state=!liveFeeds.includes(name)?"not-collected":!snapshot?"missing":stale?"stale":producerAt===null?"freshness-unverified":"available";
      return [name,{provider:spec.provider,state,observedAt,producerAt,records:snapshot&&!stale?snapshot.records:[]}];
    }));
    const visible=new Set(feeds.vehicles.records.map(v=>v.trip).filter(Boolean));
    feeds.trips.records=feeds.trips.records.filter(t=>visible.has(t.trip)).map(t=>({
      ...t,stops:t.stops.filter(s=>s.at!==null&&s.at>=at&&s.relationship!==1&&s.relationship!==2).slice(0,1),
    }));
    return {at,feeds};
  };
}
