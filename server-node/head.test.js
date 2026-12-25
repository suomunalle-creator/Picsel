import test from "node:test";
import assert from "node:assert/strict";
import { clampPos, WORLD } from "./head.js";

test("positions in the head stay numbers within the world", () => {
  assert.equal(clampPos(12.44), 12.4);
  assert.equal(clampPos(1e12), WORLD);
  assert.equal(clampPos("5"), null);
  assert.equal(clampPos(NaN), null);
});
