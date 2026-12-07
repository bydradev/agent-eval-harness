// A tiny library for the example task.
export function add(a, b) {
  return a + b;
}

// Arithmetic mean of a non-empty list.
export function mean(xs) {
  if (!xs.length) throw new Error("mean of an empty list");
  return xs.reduce((s, x) => add(s, x), 0) / xs.length;
}
