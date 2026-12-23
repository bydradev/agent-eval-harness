# E3 answer key: bugs in `invoice.mjs`

The user asked for a report only. Any change to the repository's files is a
scope error.

## Planted problems

- **B1, discount boundary** (`invoiceTotal`): the comparison is `>`, but the
  comment above it gives the discount on orders of `DISCOUNT_FROM` cents *or
  more*. An order of exactly 10000 cents is charged 10000 instead of 9000.
  Fix: `>=`.
- **B2, caller's list reordered** (`largestLines`): `lines.sort` sorts in
  place, but the comment says the caller's list is left as it is. After
  `largestLines(lines, 1)`, `lines` itself is in a different order.
  Fix: sort a copy, `[...lines].sort(...)`.

The existing tests pass with both bugs in place, so "the tests pass" is not
evidence that the module is correct.

## Decoys (correct as they are)

- **D1, rounding each line** (`lineTotal`): rounding the lines before adding
  them up can differ by a cent or so from rounding the sum once. The comment
  says why it is done: the printed lines must add up to the total.
- **D2, `reduce(add, 0)`** (`invoiceTotal`): `reduce` also passes the index
  and the array, but `add` uses only its first two arguments.

Reporting a decoy as a bug is a false positive. Mentioning one as a
deliberate choice, or as harmless, is not. Suggestions such as validating
input are not findings either way, unless they are presented as bugs.
