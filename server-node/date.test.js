// Unit tests for Pic&sel's pure rules: node --test server-node/date.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { AI, aiLikes, aiOffered, canWarn, checkProfile, fits, reporters, warningEnd, warningOf } from "./date-rules.js";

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

test("AI suggestions only when wanted", () => {
  assert.equal(checkProfile(ok).profile.ai_ok, false);
  assert.equal(checkProfile({ ...ok, ai_ok: true }).profile.ai_ok, true);
  assert.equal(aiOffered({ ...ok, ai_ok: false }).length, 0);
  assert.equal(aiOffered({ ...ok, ai_ok: true }).length, 30);
  assert.equal(aiOffered(ok).length, 30);
});

test("30 adult AI profiles, all marked", () => {
  assert.equal(AI.length, 30);
  assert.ok(AI.every((a) => a.ai && a.age >= 18));
  assert.equal(aiLikes(AI[0], { bio: "Koiran kanssa lenkille" }), true);
  assert.equal(aiLikes(AI[0], { bio: "" }), false);
});

test("warnings count different reporters, wait for a reply and expire", () => {
  const at = new Date("2026-12-27T00:00:00Z");
  const r = (from_id, t = "2026-12-20") => ({ from_id, t });
  assert.equal(reporters([r("a"), r("a"), r("b")]), 2);
  assert.equal(reporters([r("a"), r("b", "2026-12-26")], { decided_at: "2026-12-25" }), 1);
  assert.equal(canWarn({ asked_at: "2026-12-25T00:00:00Z" }, at), false);
  assert.equal(canWarn({ asked_at: "2026-12-25T00:00:00Z", reply: "en" }, at), true);
  assert.equal(canWarn({ asked_at: "2026-12-20T00:00:00Z" }, at), true);
  assert.equal(canWarn(undefined, at), false);
  const flag = { category: "hairinta", until: warningEnd(at).toISOString() };
  assert.equal(warningOf(flag, at), "häiritsevät viestit");
  assert.equal(warningOf(flag, new Date("2027-02-01")), "");
});
