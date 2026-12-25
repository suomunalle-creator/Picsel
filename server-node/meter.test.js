// node --test server-node/meter.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { daysLeft, growthPerDay, hoursLeft } from "./meter-rules.js";

test("storage estimate needs a limit and growth", () => {
  assert.equal(daysLeft(1000, 400, 100), 6);
  assert.equal(daysLeft(null, 400, 100), null);
  assert.equal(daysLeft(1000, 400, 0), null);
  assert.equal(daysLeft(1000, 1200, 100), 0);
});

test("growth needs at least a day of history", () => {
  assert.equal(growthPerDay({ ms: 0, bytes: 100 }, 300, 2 * 86400000), 100);
  assert.equal(growthPerDay({ ms: 0, bytes: 100 }, 300, 3600000), null);
  assert.equal(growthPerDay(undefined, 300, 0), null);
});

test("AI estimate is today's average pace", () => {
  assert.equal(hoursLeft(100, 80, 8), 2);
  assert.equal(hoursLeft(100, 100, 8), 0);
  assert.equal(hoursLeft(1000, 10, 12), null);
  assert.equal(hoursLeft(null, 10, 12), null);
});
