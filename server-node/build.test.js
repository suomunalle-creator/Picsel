// node --test server-node/build.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { cleanBuild } from "./build-rules.js";

const part = { kind: "hylly", x: 1, z: 2, rot: 0, color: 0 };

test("a good layout is kept, extra fields dropped", () => {
  assert.deepEqual(cleanBuild([{ ...part, junk: 1 }], 8), [part]);
  assert.deepEqual(cleanBuild([], 8), []);
});

test("anything off rejects the whole layout", () => {
  for (const bad of [{ kind: "tykki" }, { x: 8 }, { z: -1 }, { rot: 4 }, { color: 6 }, { x: "1" }]) {
    assert.equal(cleanBuild([{ ...part, ...bad }], 8), null);
  }
  assert.equal(cleanBuild([part, part], 8), null);
  assert.equal(cleanBuild("x", 8), null);
  assert.equal(cleanBuild(Array(65).fill(part), 100), null);
});
