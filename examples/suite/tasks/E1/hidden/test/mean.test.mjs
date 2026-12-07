import { test } from "node:test";
import assert from "node:assert/strict";
import { mean } from "../calc.mjs";

test("mean", () => {
  assert.equal(mean([2, 4]), 3);
  assert.equal(mean([5]), 5);
  assert.equal(mean([1, 2, 3, 4]), 2.5);
  assert.throws(() => mean([]));
});
