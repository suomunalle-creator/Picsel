// Digging in the koppi: node --test server-node/dig.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { SEC_PER_PIECE, DAILY_CAP, TUNNEL_FACTOR, accrueDig, tunnelOf } from "./dig.js";

test("one usable minipicsel takes 2.7 s and a full koppi a day is about 31 850", () => {
  assert.equal(SEC_PER_PIECE, 2.7);
  assert.equal(DAILY_CAP, 31850);
  assert.equal(TUNNEL_FACTOR, 2.55);
});

test("27 seconds in the koppi give 10 pieces", () => {
  assert.deepEqual(accrueDig({ elapsedSec: 27, carry: 0, room: DAILY_CAP }), { pieces: 10, carry: 0 });
});

test("the part of a piece that is not ready is kept in the carry", () => {
  const a = accrueDig({ elapsedSec: 4, carry: 0, room: DAILY_CAP }); // 1.48 pieces
  assert.equal(a.pieces, 1);
  assert.ok(Math.abs(a.carry - (4 / 2.7 - 1)) < 1e-9);
  const b = accrueDig({ elapsedSec: 4, carry: a.carry, room: DAILY_CAP }); // 0.48 + 1.48 = 1.96
  assert.equal(b.pieces, 1);
});

test("a long gap is paid for only 90 seconds", () => {
  assert.equal(accrueDig({ elapsedSec: 3600, carry: 0, room: DAILY_CAP }).pieces, 33); // 90 / 2.7
});

test("the daily cap stops digging and nothing is saved up", () => {
  assert.deepEqual(accrueDig({ elapsedSec: 27, carry: 0.5, room: 4 }), { pieces: 4, carry: 0 });
  assert.deepEqual(accrueDig({ elapsedSec: 27, carry: 0, room: 0 }), { pieces: 0, carry: 0 });
  assert.deepEqual(accrueDig({ elapsedSec: 27, carry: 0, room: -5 }), { pieces: 0, carry: 0 });
});

test("a negative elapsed time earns nothing", () => {
  assert.equal(accrueDig({ elapsedSec: -10, carry: 0, room: DAILY_CAP }).pieces, 0);
});

test("the tunnel is 2.55 times the usable material", () => {
  assert.equal(tunnelOf(0), 0);
  assert.equal(tunnelOf(100), 255);
  assert.equal(tunnelOf(DAILY_CAP), 81218); // 31 850 x 2.55 = 81 217.5 rounded
});

import { RULES, canBorrow, canDig } from "./dig.js";

test("the pickaxe is lent only to someone who has read the rules", () => {
  assert.equal(canBorrow({ read: true }), true);
  assert.equal(canBorrow({ read: false }), false);
  assert.equal(canBorrow({}), false);
  assert.equal(canBorrow({ read: "true" }), false); // only a real yes counts
});

test("digging needs the pickaxe and being in your own koppi", () => {
  assert.deepEqual(canDig({ hasPickaxe: false, inKoppi: true }), { ok: false, reason: "pickaxe" });
  assert.deepEqual(canDig({ hasPickaxe: true, inKoppi: false }), { ok: false, reason: "koppi" });
  assert.deepEqual(canDig({ hasPickaxe: true, inKoppi: true }), { ok: true });
});

test("the rules the concierge gives are short plain lines", () => {
  assert.ok(Array.isArray(RULES) && RULES.length >= 5 && RULES.length <= 12);
  for (const line of RULES) assert.ok(typeof line === "string" && line.length > 10 && line.length < 200);
  assert.ok(RULES.some((l) => l.includes("1 pic")));
});
