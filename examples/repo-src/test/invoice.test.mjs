import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceTotal, largestLines, lineTotal } from "../invoice.mjs";

test("lineTotal rounds to a whole cent", () => {
  assert.equal(lineTotal({ quantity: 1.5, unitCents: 333 }), 500);
});

test("invoiceTotal", () => {
  assert.equal(invoiceTotal([]), 0);
  assert.equal(invoiceTotal([{ quantity: 2, unitCents: 500 }]), 1000);
  assert.equal(invoiceTotal([{ quantity: 1, unitCents: 20000 }]), 18000);
});

test("largestLines", () => {
  const small = { quantity: 1, unitCents: 100 }, big = { quantity: 1, unitCents: 900 };
  assert.deepEqual(largestLines([small, big], 1), [big]);
});
