// Synthetic examples. Never shipped as or mixed with observed RTA records.
const start = Date.UTC(2026,11,1,17), end = start + 10 * 60_000;
export const demoCoverage = { from:start, to:end };
const traces=[
  {route:"DEMO-1",label:"Market line (demo)",color:"#116a53",points:[[41.480,-81.713],[41.483,-81.702],[41.490,-81.696],[41.495,-81.692],[41.503,-81.690],[41.510,-81.684]]},
  {route:"DEMO-2",label:"East line (demo)",color:"#995531",points:[[41.495,-81.705],[41.497,-81.694],[41.499,-81.683],[41.502,-81.669],[41.503,-81.651],[41.506,-81.635]]}
];
export const demoRoutes={routes:traces.map(x=>({id:x.route,label:x.label,color:x.color})),shapes:traces,
  stops:traces.flatMap(t=>t.points.filter((_,i)=>i%2===0).map(([lat,lon],i)=>({
    name:`${t.label.split(" ")[0]} demo stop ${i+1}`,lat,lon,services:[[t.route,"Demo terminal","demo"]],
  }))),
  calendar:{demo:{start:"20261201",end:"20261201",days:"1111111"}},
};
export function demoFrame(at) {
  const elapsed = Math.max(0, Math.min(9,Math.floor((at-start)/60_000)));
  const records = traces.flatMap((t,n)=>[0,1,2].map((_,i)=>{
    const step=(elapsed+i*2+n)%10,a=t.points[Math.floor(step/2)],b=t.points[Math.floor(step/2)+1],f=step%2/2;
    return {id:`Demo-${n+1}${i+1}`,trip:`demo-${n}${i}`,route:t.route,lat:a[0]+(b[0]-a[0])*f,lon:a[1]+(b[1]-a[1])*f,reportedAt:start+elapsed*60_000};
  }));
  const feed=(provider,records)=>({provider,records,state:"synthetic",observedAt:at,producerAt:null});
  return {at,feeds:{
    vehicles:feed("Demo",records),
    trips:feed("Demo",records.map((v,i)=>({...v,delay:i===0?elapsed*40:i===4?null:-30,stops:[]}))),
    alerts:feed("Demo",elapsed>=4?[{id:"example",title:"Demo: Stop temporarily moved", description:"Synthetic service notice. Not a real alert.",routes:["DEMO-2"],periods:[]}]:[]),
    modifications:feed("Demo",elapsed>=6?[{id:"example",trips:[records[0].trip],changes:[{delay:120,replacementStops:[]}]}]:[]),
  }};
}
