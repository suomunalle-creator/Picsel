// Unit tests for the pure parts of the pic economy: node --test server-node/pic.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { UNIT, picConfig, rateAt, accrue, feeOf } from "./pic.js";

const cfg = { rate: 100, dailyCap: 50000, feePct: 7, halvingEvery: 100_000_000 };

test("defaults: 1 pic a minute, cap 500, fee 7 %", () => {
  const c = picConfig();
  assert.equal(c.rate, 1 * UNIT);
  assert.equal(c.dailyCap, 500 * UNIT);
  assert.equal(c.feePct, 7);
});

test("the rate halves each time the whole game has mined another halvingEvery", () => {
  assert.equal(rateAt(0, cfg), 100);
  assert.equal(rateAt(99_999_999, cfg), 100);
  assert.equal(rateAt(100_000_000, cfg), 50);
  assert.equal(rateAt(250_000_000, cfg), 25);
  assert.equal(rateAt(10 ** 15, cfg), 1); // never below one unit
  assert.equal(rateAt(10 ** 15, { ...cfg, rate: 0 }), 0); // PIC_RATE=0 turns mining off
});

test("a minute earns one pic; seconds add up through the carry", () => {
  assert.deepEqual(accrue({ elapsedSec: 60, carry: 0, rate: 100, room: 1e9 }), { units: 100, carry: 0 });
  const a = accrue({ elapsedSec: 30, carry: 0, rate: 1, room: 1e9 }); // 0.5 unit
  assert.deepEqual(a, { units: 0, carry: 0.5 });
  const b = accrue({ elapsedSec: 30, carry: a.carry, rate: 1, room: 1e9 });
  assert.deepEqual(b, { units: 1, carry: 0 });
});

test("a long gap is paid for only 90 seconds", () => {
  assert.equal(accrue({ elapsedSec: 3600, carry: 0, rate: 100, room: 1e9 }).units, 150);
});

test("the daily cap stops mining and nothing is saved up", () => {
  assert.deepEqual(accrue({ elapsedSec: 60, carry: 0.4, rate: 100, room: 30 }), { units: 30, carry: 0 });
  assert.deepEqual(accrue({ elapsedSec: 60, carry: 0, rate: 100, room: 0 }), { units: 0, carry: 0 });
  assert.deepEqual(accrue({ elapsedSec: 60, carry: 0, rate: 100, room: -20 }), { units: 0, carry: 0 });
});

test("the fee is 7 % of whole pics exactly", () => {
  assert.equal(feeOf(50 * UNIT, 7), 350); // 3.5 pic
  assert.equal(50 * UNIT - feeOf(50 * UNIT, 7), 4650); // 46.5 pic to the receiver
  assert.equal(feeOf(1 * UNIT, 7), 7);
  assert.equal(feeOf(1000 * UNIT, 0), 0);
});
