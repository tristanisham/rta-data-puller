import test from "node:test";
import assert from "node:assert/strict";
import { occurrences, localISO } from "../web/replay-time.js";

test("Cleveland replay handles both sides of DST", () => {
  process.env.TZ = "America/New_York";
  const times = [Date.UTC(2026,10,1,5,30), Date.UTC(2026,10,1,6,30)];
  for (const t of times) assert.deepEqual(occurrences(localISO(t)), times);
  assert.deepEqual(occurrences("2026-11-01T01:30"), times);
  assert.deepEqual(occurrences("2026-03-08T02:30"), []);
  assert.deepEqual(occurrences("2026-11-01T02:30"), [Date.UTC(2026,10,1,7,30)]);
});
