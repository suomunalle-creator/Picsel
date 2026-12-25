// Unit tests for the word pot's pure rules: node --test server-node/guess.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWord, hintOf, isRegistered } from "./guess-rules.js";

test("a word is 2-30 letters, upper-cased the Finnish way", () => {
  assert.equal(normalizeWord("  käpy "), "KÄPY");
  assert.equal(normalizeWord("ilta"), "ILTA");
  for (const bad of ["a", "", "ab1", "kaksi sanaa", "x".repeat(31), null, undefined, 5]) assert.equal(normalizeWord(bad), null);
});

test("the hint grows by one letter per 1000 guesses and never shows the whole word", () => {
  assert.equal(hintOf("TALVI", 0), "");
  assert.equal(hintOf("TALVI", 999), "");
  assert.equal(hintOf("TALVI", 1000), "T");
  assert.equal(hintOf("TALVI", 2500), "TA");
  assert.equal(hintOf("TALVI", 999999), "TALV");
  assert.equal(hintOf("AB", 50000), "A");
});

test("only a signed-up, activated house counts as registered", () => {
  assert.equal(isRegistered({ id: "a" }), true);
  assert.equal(isRegistered({ guest_until: "2027-01-01" }), false);
  assert.equal(isRegistered({ pending: true }), false);
  assert.equal(isRegistered(null), false);
});
