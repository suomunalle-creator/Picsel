// Unit tests for the shop's pure rules: node --test server-node/shop.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { UNIT } from "./pic.js";
import { SHOP_MAX_PRICE, validPrice, quote } from "./shop-rules.js";

const cfg = { feePct: 7 };

test("the owner gets 93 %, the Kirstu 7 %, and nothing is lost", () => {
  const q = quote(50, cfg);
  assert.deepEqual(q, { gross: 50 * UNIT, fee: 350, net: 4650 });
  for (const price of [1, 7, 13, 99, 12345, SHOP_MAX_PRICE]) {
    const { gross, fee, net } = quote(price, cfg);
    assert.equal(fee + net, gross);
    assert.equal(gross, price * UNIT);
  }
});

test("a price is a whole number of pics from 0 (not for sale) to the maximum", () => {
  assert.ok(validPrice(0) && validPrice(1) && validPrice(SHOP_MAX_PRICE));
  for (const bad of [-1, 0.5, NaN, Infinity, SHOP_MAX_PRICE + 1, "5", null]) assert.equal(validPrice(bad), false);
});
