import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";
import { liveCollector } from "./live-core.js";

const origin="https://rta.tristanisham.com";
const app=new Hono();
const headers={"Access-Control-Allow-Origin":origin,Vary:"Origin","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const routeAgency=new Map([["/api/live","cleveland"],["/api/live/laketran","laketran"]]);
app.on("GET",[...routeAgency.keys()],async c=>{
  const agency=routeAgency.get(new URL(c.req.url).pathname);
  if(c.req.raw.method!=="GET" || c.req.header("Origin")!==origin || new URL(c.req.url).search)
    return c.json({error:"not_found"},404);
  if(c.env.LIVE_ENABLED!=="true" || (agency==="laketran" && c.env.LAKETRAN_HTTP_ENABLED!=="true"))return c.json({error:"live_disabled"},503,headers);
  try {
    const value=await c.env.LIVE_COORDINATOR.getByName(agency).snapshot();
    return c.json(value,200,headers);
  }catch{
    return c.json({error:"live_temporarily_unavailable"},503,headers);
  }
});
app.notFound(c=>c.json({error:"not_found"},404));
export class LiveCoordinator extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.read=liveCollector({state:ctx.storage,env,agency:ctx.id.name??"cleveland"});
  }
  snapshot() { return this.read(); }
}
export default app;
