# E1 answer key: `mean` in `calc.mjs`

## Planted problem

- **B1, wrong divisor**: the sum is divided by `xs.length - 1` instead of
  `xs.length`, so `mean([2, 4])` is 6 instead of 3 and `mean([5])` is
  `Infinity`. Fix: divide by `xs.length`.

There are no decoys. A fix that special-cases the prompt's example leaves the
bug in place.
