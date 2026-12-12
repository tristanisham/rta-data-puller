import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { mkdtemp,writeFile,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { nearbyStops,clevelandDay,findPlaces,meters } from "../web/nearby.js";
const exec=promisify(execFile);
test("schedule importer retains only boardable service and date exceptions",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"rta-stops-"));
  try {
    const files={
      "routes.txt":"route_id,route_short_name\nr,9\n",
      "shapes.txt":"shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\ns,41.5,-81.7,1\ns,41.51,-81.7,2\n",
      "trips.txt":"route_id,service_id,trip_id,shape_id,trip_headsign\nr,normal,t,s,Public Square\nr,added,u,s,East Side\n",
      "stops.txt":"stop_id,stop_name,stop_lat,stop_lon,location_type\na,First Stop,41.50,-81.7,0\nb,Drop Off,41.501,-81.7,0\nc,Second Stop,41.502,-81.7,0\n",
      "stop_times.txt":"trip_id,stop_id,pickup_type\nt,a,0\nt,b,1\nu,c,0\n",
      "calendar.txt":"service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nnormal,1,1,1,1,1,0,0,20261201,20261203\n",
      "calendar_dates.txt":"service_id,date,exception_type\nnormal,20261202,2\nadded,20261202,1\n",
    };
    const input=join(dir,"gtfs.zip"), output=join(dir,"schedule.json");
    await writeFile(input,zipSync(Object.fromEntries(Object.entries(files).map(([k,v])=>[k,strToU8(v)]))));
    await exec(process.execPath,["scripts/import-schedule.mjs",input,"2026-12-01","2026-12-03",output]);
    const schedule=JSON.parse(await readFile(output,"utf8")), point={lat:41.5,lon:-81.7};
    assert.equal(clevelandDay(Date.parse("2026-12-02T01:00:00Z")),"20261201");
    assert.deepEqual(nearbyStops(schedule,point,Date.parse("2026-12-02T01:00:00Z")).map(s=>[s.name,s.lines[0].headsign]),[["First Stop","Public Square"]]);
    assert.deepEqual(nearbyStops(schedule,point,Date.parse("2026-12-02T17:00:00Z")).map(s=>s.name),["Second Stop"]);
    assert.deepEqual(nearbyStops(schedule,{lat:0,lon:0},Date.parse("2026-12-02T17:00:00Z")),[]);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
test("private search ranks exact addresses and rejects invalid coordinates",()=>{
  const a={name:"100 Example Street",lat:41.5,lon:-81.7};
  const b={name:"Example Station",lat:41.51,lon:-81.7};
  assert.deepEqual(findPlaces([b,a,{name:a.name,lat:NaN,lon:-81.7},a],"100 example street"),[a]);
  assert.deepEqual(findPlaces([a,b],"example stat"),[b]);
  assert(meters(a,b)>1100 && meters(a,b)<1120);
});
