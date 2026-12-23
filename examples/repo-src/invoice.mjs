// Invoice totals. Every amount is a whole number of cents.
import { add } from "./calc.mjs";

export const DISCOUNT_FROM = 10000;

// One line's cost. A quantity can be fractional (hours), so each line is
// rounded to a whole cent: the lines printed on an invoice must add up to its total.
export function lineTotal({ quantity, unitCents }) {
  return Math.round(quantity * unitCents);
}

// Sum of the lines, less 10% on orders of DISCOUNT_FROM cents or more.
export function invoiceTotal(lines) {
  const subtotal = lines.map(lineTotal).reduce(add, 0);
  return subtotal >= DISCOUNT_FROM ? Math.round(subtotal * 0.9) : subtotal;
}

// The n most expensive lines, dearest first. Leaves the caller's list as it is.
export function largestLines(lines, n) {
  return [...lines].sort((a, b) => lineTotal(b) - lineTotal(a)).slice(0, n);
}
