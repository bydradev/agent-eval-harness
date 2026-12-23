Add a `median` function

`calc.mjs` has `mean`, but one very large value drags it a long way from the
rest of the list. I'd like a `median(xs)` exported beside it:

- the middle value of the list, or the mean of the two middle values when the
  list has an even length
- `median([10, 9, 2])` is 9
- it must not change the list it is given
- an empty list throws, as `mean` does

Please add tests too.
