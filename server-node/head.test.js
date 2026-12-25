import test from "node:test";
import assert from "node:assert/strict";
import { clampPos, pixelKey, WORLD } from "./head.js";

test("positions in the head stay numbers within the world", () => {
  assert.equal(clampPos(12.44), 12.4);
  assert.equal(clampPos(1e12), WORLD);
  assert.equal(clampPos("5"), null);
  assert.equal(clampPos(NaN), null);
});

test("a pixel is three whole grid steps", () => {
  assert.equal(pixelKey([1, -2, 0]), "1,-2,0");
  assert.equal(pixelKey([1.5, 0, 0]), null);
  assert.equal(pixelKey([1, 2]), null);
  assert.equal(pixelKey("1,2,3"), null);
});
