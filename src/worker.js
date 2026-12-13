import { Hono } from "hono";
import { boundedBody, decode, FEEDS, retryAt, sourceURL } from "./feeds.js";

import { byteLimit, claimReplayRead, productionPeriod, pruneRolling, readArchiveJSON, RETENTION_MS, saveRolling } from "./rolling.js";
const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const json = (data, status = 200, cache = "no-store") => Response.json(data, { status, headers: { ...noStore, "Cache-Control": cache } });
const hour = 3_600_000;
const serviceDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year:"numeric", month:"2-digit", day:"2-digit" }).format(ms);
export async function collect(env, triggerTime, upstream = (url,options)=>globalThis.fetch(url.href,options), clock = Date.now) {
  if (env.INGEST_ENABLED !== "true" || env.ROLLING_ARCHIVE !== "true" ||
      !env.DB || !env.ARCHIVE || !byteLimit(env)) return [];
  const now=clock();
  if(!Number.isSafeInteger(triggerTime)||Math.abs(now-triggerTime)>5*60_000) return [];
  // Cloudflare can schedule at a nonzero second. Key claims and archives by
  // the scheduled minute, not the invocation time or the offset within it.
  const scheduledAt=Math.floor(triggerTime/60_000)*60_000;
  // Fail closed on missing migration, failed pruning or an unhealthy quota ledger.
  await pruneRolling(env,now);
  const budget=await env.DB.prepare("SELECT bytes FROM archive_budget WHERE id=1").first();
  if(!budget || budget.bytes>=byteLimit(env)) return [];
  const state = await env.DB.prepare("SELECT * FROM poll_state").all();
  return Promise.all(Object.entries(FEEDS).map(async ([feed, spec]) => {
    const period = Math.max(productionPeriod(feed), Number(env[spec.period] || productionPeriod(feed)));
    if (!Number.isSafeInteger(period) || period > 86400 || !env[spec.token]) return { feed, state: "not_configured" };
    const previous = state.results.find((s) => s.feed === feed);
    if (previous?.next_at > scheduledAt) return { feed, state: "not_due" };
    // Claim a slot before calling upstream so duplicate cron events cannot multiply traffic.
    const claim = await env.DB.prepare("INSERT INTO poll_state(feed,next_at) VALUES (?,?) ON CONFLICT(feed) DO UPDATE SET next_at=excluded.next_at WHERE poll_state.next_at <= ?").bind(feed, scheduledAt + period * 1000, scheduledAt).run();
    if (!claim.meta.changes) return { feed, state: "already_claimed" };
    let status = 0, backoff = null;
    try {
      const u = sourceURL(feed, env[spec.token]);
      const response = await upstream(u, { redirect: "manual", signal: AbortSignal.timeout(12_000), headers: { "User-Agent": "RTA-Replay-Map/1.0 (+https://rta.tristanisham.com)", Accept: "application/x-protobuf, application/octet-stream" } });
      status = response.status;
      if (!response.ok) {
        backoff = retryAt(response.headers.get("Retry-After"), now);
        await response.body?.cancel().catch(() => {});
        throw new Error("http_failure");
      }
      const raw = await boundedBody(response);
      const collectedAt = clock();
      const parsed = decode(feed, raw);
      const stored=await saveRolling(env,{feed,scheduledAt,collectedAt,producerAt:parsed.producerAt,raw,display:parsed.display,count:parsed.count});
      if(!stored) return { feed, state:"storage_cap" };
      return { feed, state: "stored", count: parsed.count };
    } catch {
      const failures = (previous?.failure_count ?? 0) + 1;
      const delay = status === 401 || status === 403 ? 24 * hour : Math.min(6 * hour, Math.max(status === 429 ? 5 * 60_000 : 60_000, period * 1000 * 2 ** Math.min(failures, 8)));
      await env.DB.prepare("UPDATE poll_state SET next_at=?,last_status=?,failure_count=? WHERE feed=?").bind(Math.max(scheduledAt + delay, backoff ?? 0), status === 200 ? 0 : status, failures, feed).run();
      // Do not log exception messages, source URLs, credentials or payloads.
      console.warn(JSON.stringify({ event: "rta_feed_unavailable", feed, status, failures }));
      return { feed, state: "unavailable" };
    }
  }));
}

function retentionCutoff(_env, now) { return now-RETENTION_MS; }
function dataGate(env) {
  return env.PUBLIC_DATA_ENABLED === "true" && env.ROLLING_ARCHIVE === "true" && Boolean(env.ARCHIVE);
}
async function coverage(env, now) {
  const cut = retentionCutoff(env, now);
  const rows = await env.DB.batch(Object.keys(FEEDS).flatMap((feed) => [
    env.DB.prepare("SELECT collected_at FROM observations WHERE feed=? AND collected_at>=? AND collected_at<=? ORDER BY collected_at LIMIT 1").bind(feed,cut,now),
    env.DB.prepare("SELECT collected_at FROM observations WHERE feed=? AND collected_at>=? AND collected_at<=? ORDER BY collected_at DESC LIMIT 1").bind(feed,cut,now),
  ]));
  const starts = rows.filter((_,i) => i % 2 === 0).flatMap((row) => row.results.map((r) => r.collected_at));
  const ends = rows.filter((_,i) => i % 2 === 1).flatMap((row) => row.results.map((r) => r.collected_at));
  return { from: starts.length ? Math.min(...starts) : null, to: ends.length ? Math.max(...ends) : null };
}
async function snapshot(env, at, now, route) {
  const cut = retentionCutoff(env, now);
  const feeds = Object.entries(FEEDS);
  const rows = await env.DB.batch(feeds.map(([feed]) => env.DB.prepare("SELECT collected_at,producer_at,display_key FROM observations WHERE feed=? AND collected_at>=? AND collected_at<=? ORDER BY collected_at DESC LIMIT 1").bind(feed,cut,at)));
  const list = await Promise.all(feeds.map(async ([feed, spec], i) => {
    const info = rows[i].results[0];
    const period = Number(env[spec.period]) || 60;
    const ageLimit = feed === "vehicles" || feed === "trips" ? 90_000 : feed === "alerts" ? 600_000 : Math.max(600_000, period * 3000);
    const age = info?.producer_at == null ? null : at - info.producer_at;
    if (!info || at - info.collected_at > Math.max(120_000, period * 3000) || (age !== null && age > ageLimit)) return [feed, { state: info ? "stale" : "missing", observedAt: info?.collected_at ?? null, producerAt: info?.producer_at ?? null, provider: spec.provider, records: [] }];
    const values = await readArchiveJSON(env.ARCHIVE, info.display_key);
    return [feed, { state: values ? age === null ? "freshness-unverified" : "available" : "missing", observedAt: info.collected_at, producerAt: info.producer_at, provider: spec.provider, records: Array.isArray(values) ? values : [] }];
  }));
  const result = Object.fromEntries(list);
  if (route) result.vehicles.records = result.vehicles.records.filter((v) => v.route === route);
  // Expose only predictions relevant to displayed vehicles, and at most their next stop.
  const tripIds = new Set(result.vehicles.records.map((v) => v.trip).filter(Boolean));
  result.trips.records = result.trips.records.filter((v) => tripIds.has(v.trip)).map((t) => ({
    ...t,
    stops: t.stops.filter((s) => s.at !== null && s.at >= at && s.relationship !== 1 && s.relationship !== 2).slice(0,1),
  }));
  if (route) {
    result.modifications.records = result.modifications.records.filter((m) => m.trips.some((t) => tripIds.has(t)));
    result.alerts.records = result.alerts.records.filter((a) => !a.routes.length || a.routes.includes(route));
  }
  return { at, feeds: result };
}
const api = new Hono();
api.use("*", async (c, next) => {
  const { env, now } = c.env;
  if (!dataGate(env)) return json({ error:"live_data_disabled" },503);
  // Round current views to shared 15-second buckets; reads never pull upstream.
  const params = new URL(c.req.url).searchParams;
  const hasAt = params.has("at");
  const at = hasAt ? Number(params.get("at")) : Math.floor(now/15_000)*15_000;
  const route = params.get("route");
  if (!Number.isSafeInteger(at) || at <= 0 || at > now || (route !== null && !/^[A-Za-z0-9_.:-]{1,64}$/.test(route))) return json({error:"bad_query"},400);
  if (hasAt && at < retentionCutoff(env, now)) return json({error:"outside_retention"},404);
  c.set("at",at);
  c.set("route",route);
  await next();
});
api.get("/api/coverage", async (c) => json(await coverage(c.env.env,c.env.now),200,"public, max-age=15"));
api.get("/api/frame", async (c) => {
  if(!await claimReplayRead(c.env.env,c.env.now)) return json({error:"replay_read_limit"},429);
  return json(await snapshot(c.env.env,c.get("at"),c.env.now,c.get("route")),200,"private, max-age=15");
});
api.get("/api/routes", async (c) => {
  const env = c.env.env;
  if(!await claimReplayRead(env,c.env.now)) return json({error:"replay_read_limit"},429);
  const date = serviceDay(c.get("at"));
  const schedule = await env.DB.prepare("SELECT object_key FROM schedules WHERE service_from<=? AND service_through>=? ORDER BY service_from DESC LIMIT 1").bind(date,date).first();
  return json(schedule && await readArchiveJSON(env.ARCHIVE,schedule.object_key) || { routes:[], shapes:[] },200,"public, max-age=60");
});
api.notFound(() => json({error:"not_found"},404));
api.onError(() => json({error:"archive_temporarily_unavailable"},503));

export async function handle(request, env, now = Date.now(), ctx) {
  if (!new URL(request.url).pathname.startsWith("/api/")) return env.ASSETS?.fetch(request) ?? new Response("Not found", { status:404 });
  // Hono maps HEAD to GET by default; keep feed routes GET-only.
  if (request.method !== "GET") return json({error:"method_not_allowed"},405);
  return api.fetch(request, { env, now }, ctx);
}

export default {
  fetch: (request, env, ctx) => handle(request, env, Date.now(), ctx),
  async scheduled(event, env) {
    if(env.ROLLING_ARCHIVE==="true"&&env.INGEST_ENABLED!=="true"&&env.DB&&env.ARCHIVE)
      await pruneRolling(env,Date.now());
    else await collect(env, event.scheduledTime);
  },
};
