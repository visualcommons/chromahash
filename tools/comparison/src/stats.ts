/** Quantiles, and a repeatable bootstrap interval for a mean. */

/** Every interval uses the same seed, so a rerun prints the same digits. */
const SEED = 42;
const RESAMPLES = 10_000;

/** A small linear congruential generator, giving values in [0, 1). */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** The p-quantile of ascending values, interpolated between neighbours. */
export function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) throw new RangeError("quantile: empty input");
  if (!(p >= 0 && p <= 1)) throw new RangeError(`quantile: p = ${p}`);
  const at = p * (sorted.length - 1);
  const low = sorted[Math.floor(at)] ?? 0;
  const high = sorted[Math.ceil(at)] ?? 0;
  return low + (high - low) * (at - Math.floor(at));
}

export function median(values: readonly number[]): number {
  return quantile(
    [...values].sort((a, b) => a - b),
    0.5,
  );
}

/** A 95% percentile bootstrap interval for the mean. */
export function bootstrapCI(values: readonly number[]): [number, number] {
  if (values.length === 0) throw new RangeError("bootstrap: empty input");
  const random = generator(SEED);
  const means = Array.from({ length: RESAMPLES }, () => {
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[Math.floor(random() * values.length)] ?? 0;
    }
    return sum / values.length;
  }).sort((a, b) => a - b);
  return [quantile(means, 0.025), quantile(means, 0.975)];
}
