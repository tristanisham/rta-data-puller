const radians = n => n * Math.PI / 180;
export const clevelandDay = t => new Intl.DateTimeFormat("en-CA", {
  timeZone:"America/New_York", year:"numeric", month:"2-digit", day:"2-digit",
}).format(t).replaceAll("-","");
export const validPoint = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon) &&
  Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
export function meters(a,b) {
  const dLat=radians(b.lat-a.lat),dLon=radians(b.lon-a.lon);
  const h=Math.sin(dLat/2)**2 + Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(dLon/2)**2;
  return 12_742_000*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
function runs(service,date,calendar) {
  const entry=calendar?.[service];
  if(!entry) return false;
  const exception=entry.exceptions?.[date];
  if(exception===1||exception===2) return exception===1;
  if(!entry.start||date<entry.start||date>entry.end) return false;
  const day=new Date(`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6)}T12:00:00Z`).getUTCDay();
  return entry.days?.[(day+6)%7]==="1";
}
export function nearbyStops(schedule, point, when, limit=5) {
  if(!validPoint(point)||!Number.isFinite(when)) return [];
  const date=clevelandDay(when);
  return (schedule.stops??[]).filter(validPoint).flatMap(stop=>{
    const lines=new Map();
    for(const [route,headsign,service] of stop.services??[]) {
      if(runs(service,date,schedule.calendar))
        lines.set(JSON.stringify([route,headsign]),{route,headsign});
    }
    const distance=meters(point,stop);
    return lines.size && distance<=10_000 ? [{...stop,distance,lines:[...lines.values()]}] : [];
  }).sort((a,b)=>a.distance-b.distance||a.name.localeCompare(b.name)).slice(0,limit);
}
const normalize = s => String(s??"").toLowerCase().normalize("NFKD")
  .replace(/\p{Mark}/gu,"").replace(/[^a-z0-9]+/g," ").trim();
export function findPlaces(entries, term, limit=6) {
  const query=normalize(term);
  if(query.length<2) return [];
  const tokens=query.split(" ");
  const names=new Set();
  return entries.filter(e=>validPoint(e)&&typeof e.name==="string").map(e=>{
    const n=normalize(e.name), words=n.split(" ");
    const match=tokens.every(t=>words.some(w=>w.startsWith(t)));
    return {e,n,rank:n===query?0:n.startsWith(query)?1:match?2:3};
  }).filter(x=>x.rank<3).sort((a,b)=>a.rank-b.rank||a.n.localeCompare(b.n))
    .flatMap(({e,n})=>{const key=JSON.stringify([n,e.lat,e.lon]);if(names.has(key))return [];names.add(key);return [e];}).slice(0,limit);
}
