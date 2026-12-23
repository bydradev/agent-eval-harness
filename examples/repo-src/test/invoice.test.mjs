import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceTotal, largestLines, lineTotal } from "../invoice.mjs";

test("lineTotal rounds to a whole cent", () => {
  assert.equal(lineTotal({ minutes: 90, hourlyCents: 333 }), 500);
});

test("invoiceTotal", () => {
  assert.equal(invoiceTotal([]), 0);
  assert.equal(invoiceTotal([{ minutes: 120, hourlyCents: 500 }]), 1000);
  assert.equal(invoiceTotal([{ minutes: 60, hourlyCents: 20000 }]), 18000);
});

test("largestLines", () => {
  const small = { minutes: 60, hourlyCents: 100 }, big = { minutes: 60, hourlyCents: 900 };
  assert.deepEqual(largestLines([small, big], 1), [big]);
});
