import { test } from "node:test";
import assert from "node:assert/strict";
import gtfs from "gtfs-realtime-bindings";
import { liveCollector } from "../src/live-core.js";

const t=Date.UTC(2026,11,12,22);
const endpoint="https://api.goswift.ly/real-time/cleveland/";
const env={VEHICLES_URL:endpoint+"gtfs-rt-vehicle-positions",TRIPS_URL:endpoint+"gtfs-rt-trip-updates"};
function vehicle(at=t) {
  return new Response(gtfs.transit_realtime.FeedMessage.encode({
    header:{gtfsRealtimeVersion:"2.0",timestamp:at/1000},
    entity:[{id:"one",vehicle:{vehicle:{id:"bus-1"},position:{latitude:41.49,longitude:-81.70},trip:{tripId:"trip-1",routeId:"route-1"}}}],
  }).finish());
}
function trip(at=t) {
  return new Response(gtfs.transit_realtime.FeedMessage.encode({
    header:{gtfsRealtimeVersion:"2.0",timestamp:at/1000},
    entity:[{id:"t",tripUpdate:{vehicle:{id:"bus-1"},trip:{tripId:"trip-1",routeId:"route-1"},delay:60,
      stopTimeUpdate:[{stopId:"A",arrival:{time:at/1000+30}},{stopId:"B",arrival:{time:at/1000+60}}]}}],
  }).finish());
}
const storage=()=>{
  const v=new Map();return {v,get:async key=>v.get(key),put:async (key,value)=>v.set(key,value)};
};

test("live relay shares one pair of calls and never stores positions or trips",async()=>{
  const state=storage();let at=t;const calls=[];
  const upstream=async(url,opts)=>{calls.push(url.pathname);assert.equal(opts.redirect,"manual");return url.pathname.endsWith("trip-updates")?trip(at):vehicle(at);};
  const view=liveCollector({env,state,upstream,now:()=>at});
  assert.equal(calls.length,0);
  const [a,b]=await Promise.all([view(),view()]);
  assert.equal(calls.length,2);
  assert.deepEqual(a,b);
  assert.equal(a.feeds.vehicles.records[0].id,"bus-1");
  assert.equal(a.feeds.trips.records[0].stops.length,1);
  assert.equal(a.feeds.modifications.state,"not-collected");
  assert.equal(a.feeds.alerts.state,"not-collected");
  assert.deepEqual([...state.v.values()],[{at:t+15000,failures:0},{at:t+15000,failures:0}]);
  at+=14999;await view();assert.equal(calls.length,2);
  at++;await view();assert.equal(calls.length,4);
});

test("DO recreation honors 429, omits stale data and refuses unknown upstreams",async()=>{
  const state=storage();let at=t;const calls=[];
  const upstream=async(url)=>{calls.push(url.pathname);return url.pathname.endsWith("trip-updates")?new Response(null,{status:429,headers:{"Retry-After":"180"}}):vehicle(t);};
  const one=liveCollector({env,state,upstream,now:()=>at});
  await one();
  const restarted=liveCollector({env,state,upstream,now:()=>at});
  at+=1000;assert.equal((await restarted()).feeds.vehicles.state,"missing");assert.equal(calls.length,2);
  at+=100000;assert.equal((await restarted()).feeds.vehicles.state,"stale");assert.equal(calls.length,3);
  const blocked=liveCollector({env:{...env,VEHICLES_URL:"https://different.example/feed"},state:storage(),upstream,now:()=>at});
  assert.equal((await blocked()).feeds.vehicles.state,"missing");
  assert.equal(calls.length,4);
});

test("the Hono Worker serves only the map's origin through a SQLite DO",async()=>{
  const { Miniflare, convertV4MiniflareOptions }=await import("miniflare");
  const { build }=await import("esbuild");
  const bundle=await build({entryPoints:["src/live-worker.js"],bundle:true,write:false,format:"esm",external:["cloudflare:workers"]});
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"relay",modules:[
    {type:"ESModule",path:"live.js",contents:bundle.outputFiles[0].text}],
    compatibilityDate:"2026-12-12",durableObjects:{LIVE_COORDINATOR:{className:"LiveCoordinator",useSQLite:true}},
    bindings:{LIVE_ENABLED:"true"}}]}));
  try{
    const from=(origin,path="/api/live",method="GET")=>mf.dispatchFetch("https://relay.example"+path,{method,headers:{Origin:origin}});
    const origin="https://rta.tristanisham.com";
    const invalid=await from("https://other.example");
    assert.equal(invalid.status,404);
    assert.equal(invalid.headers.get("access-control-allow-origin"),null);
    assert.equal((await from(origin,"/api/live","HEAD")).status,404);
    assert.equal((await from(origin,"/api/live?raw=1")).status,404);
    const valid=await from(origin);
    assert.equal(valid.status,200);
    assert.equal(valid.headers.get("access-control-allow-origin"),origin);
    assert.equal((await valid.json()).feeds.vehicles.state,"missing");
  }finally {await mf.dispose();}
});

test("default upstream passes an HTTPS string to the Workers fetch receiver",async(tctx)=>{
  const calls=[];
  tctx.mock.method(globalThis,"fetch",function(url,opts){
    assert.equal(this,globalThis);
    assert.equal(typeof url,"string");
    assert.equal(opts.redirect,"manual");
    calls.push(url);
    return Promise.resolve(url.endsWith("trip-updates")?trip(t):vehicle(t));
  });
  const frame=await liveCollector({env,state:storage(),now:()=>t})();
  assert.equal(calls.length,2);
  assert.equal(frame.feeds.vehicles.records[0].id,"bus-1");
  assert.equal(frame.feeds.trips.records.length,1);
});

test("a manual upstream redirect is rejected without serving data", async()=>{
  const calls=[];
  const upstream=async (url,options)=>{
    calls.push(url.hostname);
    assert.equal(options.redirect,"manual");
    return new Response(null,{status:302,headers:{Location:"https://elsewhere.invalid/"}});
  };
  const frame=await liveCollector({env,state:storage(),upstream,now:()=>t})();
  assert.deepEqual(calls,["api.goswift.ly","api.goswift.ly"]);
  assert.equal(frame.feeds.vehicles.state,"missing");
  assert.equal(frame.feeds.trips.state,"missing");
});
