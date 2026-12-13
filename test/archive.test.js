import assert from "node:assert/strict";
import { test, after } from "node:test";
import { readFile } from "node:fs/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";
import gtfs from "gtfs-realtime-bindings";
import { collect, handle } from "../src/worker.js";
import { RETENTION_MS, claimReplayRead, pruneRolling, saveRolling } from "../src/rolling.js";
import { FEEDS, decode, sourceURL, retryAt } from "../src/feeds.js";

const ts=Date.UTC(2026,11,12,17);
const urls={vehicles:"https://api.goswift.ly/real-time/cleveland/gtfs-rt-vehicle-positions",trips:"https://api.goswift.ly/real-time/cleveland/gtfs-rt-trip-updates",modifications:"https://api.goswift.ly/real-time/cleveland/gtfs-rt-trip-modifications",alerts:"https://gtfs-rt.gcrta.vontascloud.com/TMGTFSRealTimeWebService/Alert/Alerts.pb"};
const payload={
  vehicles:{vehicle:{vehicle:{id:"bus-1"},trip:{tripId:"t1",routeId:"route-1",startDate:"20261212"},position:{latitude:41.5,longitude:-81.7},timestamp:ts/1000}},
  trips:{tripUpdate:{vehicle:{id:"bus-1"},trip:{tripId:"t1",routeId:"route-1",startDate:"20261212"},delay:90,timestamp:ts/1000,stopTimeUpdate:[{stopId:"s1",arrival:{delay:0,time:ts/1000+123}}]}},
  modifications:{tripModifications:{selectedTrips:[{tripIds:["t1"]}],serviceDates:["20261212"],modifications:[{propagatedModificationDelay:120,lastModifiedTime:ts/1000,replacementStops:[{stopId:"s2",travelTimeToStop:30}]}]}},
  alerts:{alert:{headerText:{translation:[{text:"Detour",language:"en"}]},activePeriod:[{start:ts/1000}],informedEntity:[{routeId:"route-1"}]}},
};
const raw=(feed,t=ts,entity=payload[feed])=>gtfs.transit_realtime.FeedMessage.encode({header:{gtfsRealtimeVersion:"2.0",timestamp:t/1000},entity:[{id:feed,...entity}]}).finish();
const config={INGEST_ENABLED:"true",PUBLIC_DATA_ENABLED:"true",ROLLING_ARCHIVE:"true"};
for(const [feed,s] of Object.entries(FEEDS)){ config[s.token]=urls[feed]; config[s.period]="60"; }
const schema=(await Promise.all(["0001_archive","0002_rolling"].map(x=>readFile(new URL(`../migrations/${x}.sql`,import.meta.url),"utf8")))).join("\n").split(";").filter(s=>s.trim());
const bundle=await build({entryPoints:["src/worker.js"],bundle:true,write:false,format:"esm",target:"es2022"});
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"rta",modules:[{type:"ESModule",path:"worker.js",contents:bundle.outputFiles[0].text}],compatibilityDate:"2026-12-12",d1Databases:["DB"],r2Buckets:["ARCHIVE"],bindings:config}]}));
after(()=>mf.dispose());
const DB=await mf.getD1Database("DB","rta"),ARCHIVE=await mf.getR2Bucket("ARCHIVE","rta"),env={...config,DB,ARCHIVE};
await DB.batch(schema.map(s=>DB.prepare(s)));
const get=(path)=>new Request("https://rta.example"+path);
const mock=(url)=>new Response(raw(Object.keys(urls).find(k=>urls[k]===url.href)));

test("start disabled; wrong method and raw archive blocked",async()=>{
  assert.deepEqual(await collect({...env,INGEST_ENABLED:"false"},ts,()=>assert.fail("upstream called")),[]);
  assert.equal((await handle(get("/api/frame"),{...env,PUBLIC_DATA_ENABLED:"false"},ts)).status,503);
  assert.equal((await handle(new Request("https://rta.example/api/frame",{method:"POST"}),env,ts)).status,405);
  assert.equal((await handle(new Request("https://rta.example/api/frame",{method:"HEAD"}),env,ts)).status,405);
  assert.equal((await handle(get("/api/raw"),env,ts)).status,404);
  assert.equal((await handle(get("/api/frame"),{...env,DB:null},ts)).status,503);
  const page = await handle(get("/"),{...env,ASSETS:{fetch: () => new Response("map assets")}},ts);
  assert.equal(await page.text(),"map assets");
  assert.equal((await handle(get("/api/frame?at="+(ts+1)),env,ts)).status,400);
});
test("decodes meaningful timestamps and zero delays",()=>{
  for(const f of Object.keys(FEEDS)){
    const v=decode(f,raw(f));assert.equal(v.producerAt,ts);assert.equal(v.count,1);assert.equal(v.display.length,1);
  }
  assert.equal(decode("vehicles",raw("vehicles")).display[0].reportedAt,ts);
  assert.equal(decode("trips",raw("trips")).display[0].stops[0].delay,0);
  assert.equal(decode("modifications",raw("modifications")).display[0].changes[0].lastModifiedAt,ts);
  assert.throws(()=>decode("vehicles",new Uint8Array([0xff])));
  assert.throws(()=>sourceURL("vehicles",urls.vehicles.replace("api.goswift.ly","another.example")));
  assert.throws(()=>sourceURL("trips",urls.vehicles));
  assert.equal(retryAt("900",ts),ts+900_000);
});
test("scheduled collection, D1 history, exact bytes, live and historical views",async()=>{
  let calls=0;
  const results=await Promise.all([collect(env,ts+7000,(u)=>{calls++;return mock(u);},()=>ts+9000),collect(env,ts+8000,(u)=>{calls++;return mock(u);},()=>ts+9000)]);
  assert.equal(calls,4);
  assert.equal(results.flat().filter(x=>x.state==="stored").length,4);
  const all=(await DB.prepare("SELECT * FROM observations").all()).results;
  assert.equal(all.length,4);
  assert.ok(all.every(row=>row.scheduled_at===ts));
  const obj=await ARCHIVE.get(all.find(x=>x.feed==="vehicles").raw_key);
  assert.deepEqual(new Uint8Array(await new Response(obj.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()),new Uint8Array(raw("vehicles")));
  const b=await (await handle(get("/api/coverage"),env,ts+12_000)).json();
  assert.deepEqual(b,{from:ts+9000,to:ts+9000});
  const future=await (await handle(get("/api/frame?at="+ts),env,ts+12_000)).json();
  assert.equal(future.feeds.vehicles.state,"missing");
  const f=await (await handle(get(`/api/frame?at=${ts+10_000}&route=route-1`),env,ts+12_000)).json();
  assert.equal(f.feeds.vehicles.records[0].id,"bus-1");
  assert.equal(f.feeds.trips.records[0].delay,90);
  assert.equal(f.feeds.alerts.records[0].title,"Detour");
  assert.equal(f.feeds.modifications.records[0].changes[0].delay,120);
  assert.doesNotMatch(JSON.stringify(f),/raw_key|api\.goswift|display_key/);
  const r=await (await handle(get(`/api/frame?at=${ts+120_000}`),env,ts+121_000)).json();
  assert.equal(r.feeds.vehicles.state,"stale");assert.deepEqual(r.feeds.vehicles.records,[]);
  const live=await mf.dispatchFetch("https://rta.example/api/frame");
  assert.equal(live.status,200);
  await DB.prepare("DELETE FROM archive_read_budget").run();
});
test("rejects invalid and stale or far-future trigger timestamps before claiming a slot",async()=>{
  for(const triggerTime of [NaN, ts+0.5, ts-300_001, ts+300_001]){
    const result=await collect({...config,DB:{prepare(){assert.fail("database touched");}},ARCHIVE:{}},triggerTime,
      ()=>assert.fail("upstream called"),()=>ts);
    assert.deepEqual(result,[]);
  }
});

test("Worker scheduled entry point stores jittered invocations once",async()=>{
  const fixtures=Object.fromEntries(Object.entries(urls).map(([feed,url])=>[url,Array.from(raw(feed))]));
  const fixtureBundle=await build({
    entryPoints:["src/worker.js"],bundle:true,write:false,format:"esm",target:"es2022",
    define:{"globalThis.fetch":"fixtureFetch"},
    banner:{js:`const fixtures=${JSON.stringify(fixtures)};
      function fixtureFetch(url){
        if(!Object.hasOwn(fixtures,url)) throw new Error("Unexpected test source");
        return new Response(Uint8Array.from(fixtures[url]));
      }`},
  });
  const fresh=new Miniflare(convertV4MiniflareOptions({workers:[{
    name:"cron",modules:[{type:"ESModule",path:"worker.js",contents:fixtureBundle.outputFiles[0].text}],
    compatibilityDate:"2026-12-12",d1Databases:["DB"],r2Buckets:["ARCHIVE"],bindings:config,
  }]}));
  try {
    const database=await fresh.getD1Database("DB","cron");
    await database.batch(schema.map(sql=>database.prepare(sql)));
    const worker=await fresh.getWorker("cron");
    const slot=(Math.floor(Date.now()/60_000)-1)*60_000;
    await worker.scheduled({scheduledTime:slot+7000,cron:"* * * * *"});
    await worker.scheduled({scheduledTime:slot+8000,cron:"* * * * *"});
    const {results}=await database.prepare("SELECT feed, scheduled_at FROM observations ORDER BY feed").all();
    assert.deepEqual(results,Object.keys(FEEDS).sort().map(feed=>({feed,scheduled_at:slot})));
  } finally { await fresh.dispose(); }
});

test("429 honors backoff and no immediate retry",async()=>{
  const later=ts+180_000;
  let calls=0;
  await collect(env,later,()=>{calls++;return new Response("stop",{status:429,headers:{"Retry-After":"900"}});},()=>later);
  assert.equal(calls,4);
  await collect(env,later+60_000,()=>assert.fail("backoff ignored"),()=>later+60_000);
  assert.equal((await DB.prepare("SELECT COUNT(*) AS n FROM observations").first()).n,4);
});
test("schedule versions select the corresponding Cleveland date",async()=>{
  await ARCHIVE.put("schedule/old.json",JSON.stringify({routes:[{id:"old"}]}));
  await ARCHIVE.put("schedule/new.json",JSON.stringify({routes:[{id:"new"}]}));
  await DB.batch([
    DB.prepare("INSERT INTO schedules VALUES(?,?,?)").bind("2026-12-11","2026-12-11","schedule/old.json"),
    DB.prepare("INSERT INTO schedules VALUES(?,?,?)").bind("2026-12-12","2026-12-15","schedule/new.json"),
  ]);
  const before=Date.UTC(2026,11,12,4,59), after=before+60_000;
  assert.equal((await (await handle(get("/api/routes?at="+before),env,after+1000)).json()).routes[0].id,"old");
  assert.equal((await (await handle(get("/api/routes?at="+after),env,after+1000)).json()).routes[0].id,"new");
});

test("replay all 68 previously captured source snapshots locally", { skip: !process.env.RTA_CAPTURE_DIR }, async()=>{
  const dirs={vehicles:"gtfs-rt-vehicle-positions",trips:"gtfs-rt-trip-updates",modifications:"gtfs-rt-trip-modifications",alerts:"Alerts.pb"};
  const base=process.env.RTA_CAPTURE_DIR;
  const fresh=new Miniflare(convertV4MiniflareOptions({workers:[{name:"capture",modules:[{type:"ESModule",path:"worker.js",contents:bundle.outputFiles[0].text}],compatibilityDate:"2026-12-12",d1Databases:["DB"],r2Buckets:["ARCHIVE"]}]}));
  try {
    const database=await fresh.getD1Database("DB","capture"), bucket=await fresh.getR2Bucket("ARCHIVE","capture");
    await database.batch(schema.map(s=>database.prepare(s)));
    const local={...env,DB:database,ARCHIVE:bucket};
    for(let n=1;n<=17;n++){
      const slot=ts+n*180_000;
      const results=await collect(local,slot,async (u)=>{
        const key=Object.keys(urls).find(k=>urls[k]===u.href);
        const buffer=await readFile(`${base}/${dirs[key]}/${String(n).padStart(3,"0")}.pb`);
        return new Response(buffer);
      },()=>slot+1000);
      assert.equal(results.filter(r=>r.state==="stored").length,4);
    }
    const counts=(await database.prepare("SELECT feed,COUNT(*) AS n FROM observations GROUP BY feed").all()).results;
    assert.deepEqual(Object.fromEntries(counts.map(({feed,n})=>[feed,n])),{alerts:17,modifications:17,trips:17,vehicles:17});
  }finally{await fresh.dispose();}
});

test("read quota is fail-closed and resets only on a later UTC day",async()=>{
  const day=Math.floor(ts/86_400_000);
  await DB.prepare("UPDATE archive_read_budget SET day=?,used=10000 WHERE id=1").bind(day).run();
  assert.equal(await claimReplayRead(env,ts),false);
  assert.equal((await handle(get("/api/frame?at="+ts),env,ts)).status,429);
  assert.equal(await claimReplayRead(env,ts+86_400_000),true);
  assert.equal(await claimReplayRead(env,ts),false);
});

test("72-hour expiry and byte budget account for competing writes and failed deletes",async()=>{
  const entry={feed:"vehicles",scheduledAt:ts+600_000,collectedAt:ts+600_000,producerAt:ts,raw:raw("vehicles"),display:[],count:1};
  const base=(await DB.prepare("SELECT bytes FROM archive_budget").first()).bytes;
  const limit=String(base+6500);
  const r=await Promise.all([saveRolling({...env,ARCHIVE_BYTE_LIMIT:limit},entry),saveRolling({...env,ARCHIVE_BYTE_LIMIT:limit},{...entry,feed:"trips"})]);
  assert.equal(r.filter(Boolean).length,1);
  const added=(await DB.prepare("SELECT bytes FROM archive_budget").first()).bytes;
  assert.ok(added<=Number(limit));
  assert.equal((await handle(get("/api/frame?at="+ts),env,ts+RETENTION_MS+1)).status,404);
  await assert.rejects(pruneRolling({...env,ARCHIVE:{delete:async()=>{throw Error("test");}}},entry.collectedAt+RETENTION_MS));
  assert.equal((await DB.prepare("SELECT bytes FROM archive_budget").first()).bytes,added);
  assert.equal(await pruneRolling(env,entry.collectedAt+RETENTION_MS),5);
  assert.equal((await DB.prepare("SELECT bytes FROM archive_budget").first()).bytes,0);
  assert.equal((await DB.prepare("SELECT count(*) as n FROM observations").first()).n,0);
  assert.equal((await ARCHIVE.list({prefix:"rolling/"})).objects.length,0);
});
