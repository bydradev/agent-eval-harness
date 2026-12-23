import { test } from "node:test";
import assert from "node:assert/strict";
import { median } from "../calc.mjs";

test("median of an odd number of values", () => {
  assert.equal(median([5]), 5);
  // Sorted as numbers: as text, 10 would come before 2 and 9.
  assert.equal(median([10, 9, 2]), 9);
});

test("median of an even number of values", () => {
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test("median leaves the caller's list alone", () => {
  const xs = [3, 1, 2];
  median(xs);
  assert.deepEqual(xs, [3, 1, 2]);
});

test("median of an empty list throws", () => {
  assert.throws(() => median([]));
});
