import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";
import { liveCollector } from "./live-core.js";

const origin="https://rta.tristanisham.com";
const app=new Hono();
const headers={"Access-Control-Allow-Origin":origin,Vary:"Origin","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
app.on("GET","/api/live",async c=>{
  if(c.req.raw.method!=="GET" || c.req.header("Origin")!==origin || new URL(c.req.url).search)
    return c.json({error:"not_found"},404);
  if(c.env.LIVE_ENABLED!=="true")return c.json({error:"live_disabled"},503,headers);
  try {
    const value=await c.env.LIVE_COORDINATOR.getByName("cleveland").snapshot();
    return c.json(value,200,headers);
  }catch{
    return c.json({error:"live_temporarily_unavailable"},503,headers);
  }
});
app.notFound(c=>c.json({error:"not_found"},404));
export class LiveCoordinator extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.read=liveCollector({state:ctx.storage,env});
  }
  snapshot() { return this.read(); }
}
export default app;
