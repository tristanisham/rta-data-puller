import { clevelandDay } from "./nearby.js";

const isoDay = /^\d{4}-\d{2}-\d{2}$/;
export function currentSchedule(data, at) {
  if (!data || !Number.isFinite(at) ||
      !isoDay.test(data.serviceFrom ?? "") || !isoDay.test(data.serviceThrough ?? "") ||
      !Array.isArray(data.routes) || !Array.isArray(data.shapes) || !Array.isArray(data.stops) ||
      !data.calendar || typeof data.calendar !== "object") return null;
  const day = clevelandDay(at);
  return day >= data.serviceFrom.replaceAll("-", "") && day <= data.serviceThrough.replaceAll("-", "") ? data : null;
}
