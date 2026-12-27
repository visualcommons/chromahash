import assert from "node:assert/strict";
import { test } from "node:test";
import { bootstrapCI, median, quantile } from "./stats.ts";

test("quantiles interpolate, and refuse what has none", () => {
  assert.equal(quantile([1, 2, 3, 5], 0), 1);
  assert.equal(quantile([1, 2, 3, 5], 1), 5);
  assert.equal(quantile([0, 10], 0.25), 2.5);
  assert.equal(median([9, 1, 5]), 5);
  assert.throws(() => quantile([], 0.5), RangeError);
  assert.throws(() => quantile([1], 1.5), RangeError);
});

test("the interval is repeatable, holds the mean, and narrows with more data", () => {
  const sample = Array.from({ length: 40 }, (_, i) => (i * 7) % 11);
  const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
  const [low, high] = bootstrapCI(sample);
  assert.deepEqual(bootstrapCI(sample), [low, high]);
  assert.ok(low < mean && mean < high);
  const [low4, high4] = bootstrapCI([
    ...sample,
    ...sample,
    ...sample,
    ...sample,
  ]);
  // Four times the data halves the width.
  assert.ok(Math.abs((high4 - low4) / (high - low) - 0.5) < 0.05);
  assert.deepEqual(bootstrapCI([3, 3, 3]), [3, 3]);
  assert.throws(() => bootstrapCI([]), RangeError);
});
