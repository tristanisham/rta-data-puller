import { readFile, writeFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";

const [input, from, through, output, source="Greater Cleveland Regional Transit Authority (GCRTA)"] = process.argv.slice(2);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s??"") && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
if (!input || !output || !isDate(from) || !isDate(through) || through<from) throw Error("Usage: node scripts/import-schedule.mjs schedule.zip YYYY-MM-DD YYYY-MM-DD output.json [source name]");
let expanded = 0;
const zip = unzipSync(await readFile(input), {filter: ({name,originalSize}) => {
  if(!["routes.txt","trips.txt","shapes.txt","feed_info.txt","stops.txt","stop_times.txt","calendar.txt","calendar_dates.txt"].includes(name)) return false;
  expanded+=originalSize;
  if(expanded>128*1024*1024) throw Error("GTFS tables exceed 128 MiB");
  return true;
}});
const csv = (name, optional=false) => {
  if(!zip[name]) {if(optional)return [];throw Error(`Missing ${name}`);}
  return parse(zip[name],{bom:true,columns:true,skip_empty_lines:true,max_record_size:10_000});
};
const clean = (v) => String(v??"").trim().slice(0,160);
const feed = csv("feed_info.txt",true)[0];
for(const [column,date,ok] of [["feed_start_date",from,(a,b)=>a>=b],["feed_end_date",through,(a,b)=>a<=b]]) {
  if(feed?.[column] && !ok(date.replaceAll("-",""),feed[column])) throw Error("Selected date range exceeds the feed_info service range");
}
const routes = csv("routes.txt").map(r=>({id:clean(r.route_id),label:[clean(r.route_short_name),clean(r.route_long_name)].filter(Boolean).join(" · ") || clean(r.route_id),color:/^[a-f0-9]{6}$/i.test(r.route_color)?`#${r.route_color}`:"#14604f"})).filter(x=>x.id);
const routeById=new Map(routes.map(r=>[r.id,r]));
const shapesById=new Map();
for(const s of csv("shapes.txt")) {
  const lat=Number(s.shape_pt_lat),lon=Number(s.shape_pt_lon),sequence=Number(s.shape_pt_sequence);
  if(!s.shape_pt_lat?.trim()||!s.shape_pt_lon?.trim()||!s.shape_pt_sequence?.trim()||!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(sequence)||Math.abs(lat)>90||Math.abs(lon)>180)continue;
  const id=clean(s.shape_id); if(!shapesById.has(id))shapesById.set(id,[]);
  shapesById.get(id).push([sequence,lat,lon]);
}
const shapes=[],used=new Set();
const trips=csv("trips.txt");
for(const trip of trips) {
  const id=clean(trip.shape_id),route=routeById.get(clean(trip.route_id));
  if(!id||!route)continue;
  const key=JSON.stringify([route.id,id]);
  if(used.has(key))continue;
  used.add(key);
  const points=shapesById.get(id);
  if(points?.length>1)shapes.push({route:route.id,color:route.color,points:points.sort((a,b)=>a[0]-b[0]).map(([,lat,lon])=>[+lat.toFixed(5),+lon.toFixed(5)])});
}
if(!routes.length||!shapes.length)throw Error("No usable route geometry");
const gtfsDate=(s)=>/^\d{8}$/.test(s??"")&&isDate(`${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6)}`);
const calendar=Object.create(null);
const weekdays=["monday","tuesday","wednesday","thursday","friday","saturday","sunday"];
for(const row of csv("calendar.txt",true)) {
  const service=clean(row.service_id);
  if(service&&gtfsDate(row.start_date)&&gtfsDate(row.end_date)&&row.start_date<=row.end_date)
    calendar[service]={start:row.start_date,end:row.end_date,days:weekdays.map(day=>row[day]==="1"?"1":"0").join(""),exceptions:Object.create(null)};
}
for(const row of csv("calendar_dates.txt",true)) {
  const service=clean(row.service_id), type=Number(row.exception_type);
  if(!service||!gtfsDate(row.date)||(type!==1&&type!==2)) continue;
  (calendar[service]??={exceptions:Object.create(null)}).exceptions[row.date]=type;
}
const tripById=new Map(trips.flatMap(t=>{
  const route=clean(t.route_id),service=clean(t.service_id),id=clean(t.trip_id);
  const headsign=clean(t.trip_headsign);
  return id&&routeById.has(route)&&calendar[service]?[[id,[route,headsign,service]]]:[];
}));
const stopById=new Map(csv("stops.txt",true).flatMap(s=>{
  const id=clean(s.stop_id),name=clean(s.stop_name),lat=Number(s.stop_lat),lon=Number(s.stop_lon);
  if(!id||!name||!["","0"].includes(clean(s.location_type))||!clean(s.stop_lat)||!clean(s.stop_lon)||
     !Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180) return [];
  return [[id,{id,name,lat:+lat.toFixed(6),lon:+lon.toFixed(6),services:new Map()}]];
}));
for(const row of csv("stop_times.txt",true)) {
  if(!["","0"].includes(clean(row.pickup_type))) continue;
  const stop=stopById.get(clean(row.stop_id)), trip=tripById.get(clean(row.trip_id));
  if(!stop||!trip) continue;
  const headsign=clean(row.stop_headsign);
  const line=headsign?[trip[0],headsign,trip[2]]:trip;
  stop.services.set(JSON.stringify(line),line);
}
const stops=[...stopById.values()].filter(s=>s.services.size).map(s=>({...s,services:[...s.services.values()]}));
const body=JSON.stringify({source,serviceFrom:from,serviceThrough:through,routes,shapes,stops,calendar});
if(Buffer.byteLength(body)>8*1024*1024)throw Error("Schedule exceeds 8 MiB; simplify shapes or index stops separately before publishing");
const key=`schedule/${from}/${createHash("sha256").update(body).digest("hex")}.json`;
await writeFile(output,body,{flag:"wx"});
console.log(JSON.stringify({routeCount:routes.length,shapeCount:shapes.length,stopCount:stops.length,serviceFrom:from,serviceThrough:through,objectKey:key}));
