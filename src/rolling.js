export const RETENTION_MS=72*60*60*1000;
// Includes a conservative per-object overhead; RTA is only part of a shared allowance.
export const MAX_ARCHIVE_BYTES=4_000_000_000;
const MINUTES={vehicles:1,trips:1,modifications:3,alerts:3};
export const productionPeriod=(feed)=>MINUTES[feed]*60;
export const byteLimit=(env)=>{
  const n=Number(env.ARCHIVE_BYTE_LIMIT ?? MAX_ARCHIVE_BYTES);
  return Number.isSafeInteger(n)&&n>0&&n<=MAX_ARCHIVE_BYTES?n:0;
};
const compressed=async (value)=>new Uint8Array(await new Response(
  new Blob([value]).stream().pipeThrough(new CompressionStream("gzip"))
).arrayBuffer());
export async function saveRolling(env,{feed,scheduledAt,collectedAt,producerAt,raw,display,count}) {
  const [rawGzip,displayGzip]=await Promise.all([compressed(raw),compressed(JSON.stringify(display))]);
  const root="rolling/"+feed+"/"+scheduledAt;
  const rawKey=root+".pb.gz", displayKey=root+".json.gz";
  const bytes=rawGzip.length+displayGzip.length+4096;
  // A single transactional batch serializes parallel feed reservations. If a writer
  // dies after reserving, the complete reservation stays until both keys are deleted.
  const held=await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO archive_reservations SELECT ?,?,?,?,?,? WHERE (SELECT bytes FROM archive_budget WHERE id=1)+? <= ?")
      .bind(feed,scheduledAt,collectedAt+RETENTION_MS,rawKey,displayKey,bytes,bytes,byteLimit(env)),
    env.DB.prepare("UPDATE archive_budget SET bytes=bytes+? WHERE id=1 AND changes()=1").bind(bytes),
  ]);
  if(held[0].meta.changes!==1) return false;
  const stored=await Promise.allSettled([
    env.ARCHIVE.put(rawKey,rawGzip,{httpMetadata:{contentType:"application/gzip"}}),
    env.ARCHIVE.put(displayKey,displayGzip,{httpMetadata:{contentType:"application/gzip"}}),
  ]);
  if(stored.some((entry)=>entry.status!=="fulfilled")) throw Error("archive_write");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO observations VALUES (?,?,?,?,?,?,?)").bind(feed,collectedAt,scheduledAt,producerAt,rawKey,displayKey,count),
    env.DB.prepare("UPDATE poll_state SET last_status=200,failure_count=0 WHERE feed=?").bind(feed),
  ]);
  return true;
}

export async function pruneRolling(env,now) {
  const old=(await env.DB.prepare("SELECT * FROM archive_reservations WHERE expires_at<=? ORDER BY expires_at LIMIT 50").bind(now).all()).results;
  if(!old.length) return 0;
  // Reads already hide expired rows. Release the quota only when deletion succeeds.
  await env.ARCHIVE.delete(old.flatMap(x=>[x.raw_key,x.display_key]));
  await env.DB.batch(old.flatMap(row=>[
    env.DB.prepare("DELETE FROM observations WHERE feed=? AND scheduled_at=?").bind(row.feed,row.scheduled_at),
    env.DB.prepare("DELETE FROM archive_reservations WHERE feed=? AND scheduled_at=?").bind(row.feed,row.scheduled_at),
    env.DB.prepare("UPDATE archive_budget SET bytes=bytes-? WHERE id=1 AND changes()=1").bind(row.bytes),
  ]));
  return old.length;
}

export async function readArchiveJSON(bucket,key) {
  const object=await bucket.get(key);
  if(!object) return null;
  if(!key.endsWith(".gz")) return object.json();
  return new Response(object.body.pipeThrough(new DecompressionStream("gzip"))).json();
}

export async function claimReplayRead(env,now) {
  const day=Math.floor(now/86_400_000);
  const result=await env.DB.prepare(
    "INSERT INTO archive_read_budget VALUES(1,?,1) ON CONFLICT(id) DO UPDATE SET day=excluded.day, used=CASE WHEN day=excluded.day THEN used+1 ELSE 1 END WHERE day<excluded.day OR (day=excluded.day AND used<10000)"
  ).bind(day).run();
  return result.meta.changes===1;
}
