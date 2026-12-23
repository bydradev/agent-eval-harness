// Invoice totals. Every amount is a whole number of cents.
import { add } from "./calc.mjs";

export const DISCOUNT_FROM = 10000;

// One line's cost: whole minutes at an hourly rate. Each line is rounded to a
// whole cent, so the lines printed on an invoice add up to its subtotal.
export function lineTotal({ minutes, hourlyCents }) {
  return Math.round((minutes * hourlyCents) / 60);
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
