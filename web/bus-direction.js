import { meters, validPoint } from "./nearby.js";

export function nextReportedStop(trip, at) {
  return trip?.stops?.find(stop => Number.isFinite(stop.at) && stop.at >= at &&
    stop.relationship !== 1 && stop.relationship !== 2);
}

const radians = degrees => degrees * Math.PI / 180;

// A measured heading follows the road. Without one, the next reported
// stop is only a directional hint, not a prediction of the bus's path.
export function busHeading(vehicle, nextStop) {
  const { bearing } = vehicle;
  if (Number.isFinite(bearing) && bearing >= 0 && bearing <= 360) return bearing % 360;
  if (!validPoint(vehicle) || !validPoint(nextStop) || meters(vehicle, nextStop) < 15) return null;
  const from = radians(vehicle.lat), to = radians(nextStop.lat);
  const delta = radians(nextStop.lon - vehicle.lon);
  const east = Math.sin(delta) * Math.cos(to);
  const north = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(delta);
  return (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
}
