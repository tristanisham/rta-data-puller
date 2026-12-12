import gtfs from "gtfs-realtime-bindings";

export const FEEDS = {
  vehicles: { title: "Vehicle positions", provider: "Swiftly", token: "VEHICLES_URL", period: "VEHICLES_INTERVAL_SECONDS" },
  trips: { title: "Trip updates", provider: "Swiftly", token: "TRIPS_URL", period: "TRIPS_INTERVAL_SECONDS" },
  modifications: { title: "Trip modifications", provider: "Swiftly", token: "MODIFICATIONS_URL", period: "MODIFICATIONS_INTERVAL_SECONDS" },
  alerts: { title: "Service alerts", provider: "Vontas", token: "ALERTS_URL", period: "ALERTS_INTERVAL_SECONDS" },
};
const FeedMessage = gtfs.transit_realtime.FeedMessage;
const number = (v) => v == null ? null : Number(v);
const time = (v) => number(v) === null || !Number.isSafeInteger(Number(v)) || Number(v) <= 0 ? null : Number(v) * 1000;
const label = (v) => typeof v === "string" ? v.slice(0, 2000) : null;
const status = (v, key) => Object.hasOwn(v ?? {}, key) ? v[key] : null;
const translation = (v) => label(v?.translation?.find((i) => /^en(?:-|$)/i.test(i.language ?? ""))?.text ?? v?.translation?.[0]?.text);
const delay = (v) => status(v, "delay");

export function decode(feed, bytes) {
  const message = FeedMessage.decode(bytes);
  if (!message.header || !Object.hasOwn(message.header, "gtfsRealtimeVersion") || !/^2\./.test(message.header.gtfsRealtimeVersion)) throw new Error("invalid_feed_header");
  if (message.header.incrementality === 1) throw new Error("differential_feed_not_supported");
  const entities = message.entity.filter((e) => !e.isDeleted);
  const display = [];
  const shapes = new Map();
  for (const e of entities) if (e.shape?.shapeId && e.shape.encodedPolyline?.length <= 50_000) shapes.set(e.shape.shapeId,e.shape.encodedPolyline);
  for (const e of entities) {
    if (feed === "vehicles" && e.vehicle?.position) {
      const v = e.vehicle, p = v.position;
      if (!Object.hasOwn(p, "latitude") || !Object.hasOwn(p, "longitude") || !Number.isFinite(p.latitude) || !Number.isFinite(p.longitude) || Math.abs(p.latitude) > 90 || Math.abs(p.longitude) > 180) continue;
      display.push({ id: label(v.vehicle?.id) ?? label(e.id), label: label(v.vehicle?.label), trip: label(v.trip?.tripId), route: label(v.trip?.routeId), startDate: label(v.trip?.startDate), lat: p.latitude, lon: p.longitude, bearing: status(p,"bearing"), speed: status(p,"speed"), stop: label(v.stopId), reportedAt: time(status(v, "timestamp")) });
    } else if (feed === "trips" && e.tripUpdate) {
      const v = e.tripUpdate;
      if (!v.trip?.tripId) continue;
      const stops = v.stopTimeUpdate.filter((stop) => stop.stopId || Object.hasOwn(stop, "stopSequence")).map((stop) => ({
        id: label(stop.stopId), sequence: status(stop,"stopSequence"),
        at: time(status(stop.arrival, "time")) ?? time(status(stop.departure, "time")),
        delay: delay(stop.arrival) ?? delay(stop.departure), relationship: status(stop, "scheduleRelationship"),
      }));
      display.push({ trip: label(v.trip.tripId), route: label(v.trip.routeId), startDate: label(v.trip.startDate), vehicle: label(v.vehicle?.id), reportedAt: time(status(v, "timestamp")), delay: delay(v), relationship: status(v.trip,"scheduleRelationship"), stops });
    } else if (feed === "alerts" && e.alert) {
      const a = e.alert;
      display.push({ id: label(e.id), title: translation(a.headerText), description: translation(a.descriptionText), periods: a.activePeriod.map((p) => ({ start: time(status(p,"start")), end: time(status(p,"end")) })), routes: [...new Set(a.informedEntity.map((i) => label(i.routeId)).filter(Boolean))] });
    } else if (feed === "modifications" && e.tripModifications) {
      const m = e.tripModifications;
      display.push({ id: label(e.id), trips: m.selectedTrips.flatMap((s) => s.tripIds ?? []).map(label).filter(Boolean), detours: m.selectedTrips.filter(s=>shapes.has(s.shapeId)).map(s=>({ trips:s.tripIds.map(label), polyline: shapes.get(s.shapeId) })), dates: (m.serviceDates ?? []).map(label), changes: m.modifications.map((v) => ({ delay: status(v,"propagatedModificationDelay"), lastModifiedAt: time(status(v,"lastModifiedTime")), replacementStops: (v.replacementStops ?? []).map((s) => ({ id: label(s.stopId), travelTime: status(s,"travelTimeToStop") })) })) });
    }
  }
  return { producerAt: time(status(message.header, "timestamp")), count: message.entity.length, display };
}

export function sourceURL(feed, input) {
  const u = new URL(input);
  const valid = feed === "alerts"
    ? u.hostname === "gtfs-rt.gcrta.vontascloud.com" && u.pathname === "/TMGTFSRealTimeWebService/Alert/Alerts.pb" && !u.search
    : u.hostname === "api.goswift.ly" && ({
        vehicles: /\/real-time\/cleveland\/gtfs-rt-vehicle-positions$/,
        trips: /\/real-time\/cleveland\/gtfs-rt-trip-updates$/,
        modifications: /\/real-time\/cleveland\/gtfs-rt-trip-modifications$/,
      })[feed].test(u.pathname);
  if (!valid || u.protocol !== "https:" || u.username || u.password || u.port || u.hash) throw new Error("invalid_feed_source");
  return u;
}

export async function boundedBody(response, limit = 4 * 1024 * 1024) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("empty_feed");
  let size = 0;
  const parts = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw new Error("feed_too_large");
      parts.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  if (!size) throw new Error("empty_feed");
  return bytes;
}

export function retryAt(value, now) {
  const delay = /^\d+$/.test(value ?? "") ? Number(value) * 1000 : Date.parse(value ?? "") - now;
  return Number.isFinite(delay) && delay >= 0 ? now + delay : null;
}
