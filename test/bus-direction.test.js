import test from "node:test";
import assert from "node:assert/strict";
import { busHeading, nextReportedStop } from "../web/bus-direction.js";

const bus = { lat: 41.5, lon: -81.7 };
test("reported bearing follows the road, including due north", () => {
  for (const angle of [0, 90, 180, 270, 360]) {
    assert.equal(busHeading({ ...bus, bearing: angle }, { lat: 41.4, lon: -81.7 }), angle % 360);
  }
});

test("falls back to the bearing toward the next stop", () => {
  assert.equal(busHeading(bus, { lat: 41.51, lon: -81.7 }), 0);
  assert.equal(busHeading(bus, { lat: 41.49, lon: -81.7 }), 180);
  assert.ok(Math.abs(busHeading(bus, { lat: 41.5, lon: -81.69 }) - 90) < 0.01);
  assert.ok(Math.abs(busHeading({ ...bus, bearing: -1 }, { lat: 41.5, lon: -81.71 }) - 270) < 0.01);
});

test("omits the arrow rather than guessing at missing or coincident stops", () => {
  assert.equal(busHeading({ ...bus, bearing: null }), null);
  assert.equal(busHeading({ ...bus, bearing: "90" }), null);
  assert.equal(busHeading(bus, { lat: 41.50001, lon: -81.7 }), null);
  assert.equal(busHeading(bus, { lat: 100, lon: -81.7 }), null);
});

test("next stop excludes past, skipped and unscheduled predictions", () => {
  const next = { at: 20, id: "next" };
  assert.equal(nextReportedStop({ stops: [
    { at: 9 }, { at: 11, relationship: 1 }, { at: 12, relationship: 2 }, next,
  ] }, 10), next);
  assert.equal(nextReportedStop({ stops: [next] }, 21), undefined);
});
