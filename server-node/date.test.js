// Unit tests for Pic&sel's pure rules: node --test server-node/date.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { AI, aiLikes, checkProfile, fits } from "./date-rules.js";

const ok = { age: 30, gender: "mies", seeking: ["nainen"], city: "Oulu", bio: "Saunaa", consent: true };

test("adults only, with gender, seeking and consent", () => {
  assert.ok(checkProfile(ok).profile);
  for (const bad of [{ age: 17 }, { age: 30.5 }, { gender: "x" }, { seeking: [] }, { consent: false }]) {
    assert.ok(checkProfile({ ...ok, ...bad }).error);
  }
});

test("both sides must be looking for each other", () => {
  assert.equal(fits({ gender: "mies", seeking: ["nainen"] }, { gender: "nainen", seeking: ["mies"] }), true);
  assert.equal(fits({ gender: "mies", seeking: ["nainen"] }, { gender: "nainen", seeking: ["nainen"] }), false);
});

test("30 adult AI profiles, all marked", () => {
  assert.equal(AI.length, 30);
  assert.ok(AI.every((a) => a.ai && a.age >= 18));
  assert.equal(aiLikes(AI[0], { bio: "Koiran kanssa lenkille" }), true);
  assert.equal(aiLikes(AI[0], { bio: "" }), false);
});
