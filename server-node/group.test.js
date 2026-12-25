import test from "node:test";
import assert from "node:assert/strict";
import { cleanCode, newCode } from "./group-rules.js";

test("house codes look like plates and survive typing", () => {
  assert.match(newCode(), /^[A-Z]{3}-\d{3}$/);
  assert.equal(newCode(() => 0), "AAA-000");
  assert.equal(cleanCode(" abc 123 "), "ABC-123");
  assert.equal(cleanCode("abc123"), "ABC-123");
  assert.equal(cleanCode("AB-1234"), null);
  assert.equal(cleanCode({ $ne: 1 }), null);
});
