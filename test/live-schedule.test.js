import { test } from "node:test";
import assert from "node:assert/strict";
import { currentSchedule } from "../web/live-schedule.js";

const schedule = {serviceFrom:"2026-11-29",serviceThrough:"2027-03-13",routes:[],shapes:[],stops:[],calendar:{}};
test("live schedule is bounded by Cleveland service dates, not UTC dates", () => {
  assert.equal(currentSchedule(schedule, Date.parse("2026-11-29T04:59:59Z")),null);
  assert.equal(currentSchedule(schedule, Date.parse("2026-11-29T05:00:00Z")),schedule);
  assert.equal(currentSchedule(schedule, Date.parse("2027-03-14T04:59:59Z")),schedule);
  assert.equal(currentSchedule(schedule, Date.parse("2027-03-14T05:00:00Z")),null);
});
test("missing or malformed static schedule does not enter the live view", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  for (const data of [null, [], {}, {...schedule, stops:null}, {...schedule, serviceFrom:"bad"}]) {
    assert.equal(currentSchedule(data, now),null);
  }
});
