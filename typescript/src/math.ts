/**
 * Arithmetic every implementation computes the same way, bit for bit
 * (`rust/src/math_utils.rs`).
 */

export type Mat3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];
export type Vec3 = readonly [number, number, number];

// Math.PI / Math.LN2 are the exact IEEE-754 doubles the spec's portable math
// uses, so referencing them keeps this port bit-identical to the Rust core.
export const PI = Math.PI;
const LN2 = Math.LN2;

/** Round half away from zero (NOT banker's rounding). Per spec §2.2. */
export function roundHalfAwayFromZero(x: number): number {
  return x >= 0 ? Math.floor(x + 0.5) : Math.ceil(x - 0.5);
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Sign matching Rust's `f64::signum` for the values seen here (+0 → +1). */
export function signum(x: number): number {
  return x < 0 ? -1 : 1;
}

/** Portable natural logarithm. Range-reduces to [1, 2) then a fast series. */
function portableLn(x: number): number {
  if (x <= 0) return Number.NEGATIVE_INFINITY;
  if (x === 1) return 0;

  let m = x;
  let e = 0;
  while (m >= 2.0) {
    m /= 2.0;
    e += 1;
  }
  while (m < 1.0) {
    m *= 2.0;
    e -= 1;
  }

  const u = (m - 1.0) / (m + 1.0);
  const u2 = u * u;
  let term = u;
  let sum = u;
  let k = 1;
  while (k <= 20) {
    term *= u2;
    sum += term / (2 * k + 1);
    k += 1;
  }

  return 2.0 * sum + e * LN2;
}

/** Portable exponential. exp(x) = 2^k · exp(r), r ∈ [-ln2/2, ln2/2]. */
function portableExp(x: number): number {
  if (x === 0) return 1.0;

  const k = Math.floor(x / LN2 + 0.5);
  const r = x - k * LN2;

  let term = 1.0;
  let sum = 1.0;
  let i = 1;
  while (i <= 25) {
    term *= r / i;
    sum += term;
    i += 1;
  }

  let result = sum;
  if (k >= 0) {
    for (let j = 0; j < k; j++) result *= 2.0;
  } else {
    for (let j = 0; j < -k; j++) result /= 2.0;
  }
  return result;
}

/** Portable power: base^exponent via exp(exponent · ln(base)). */
export function portablePow(base: number, exponent: number): number {
  if (base === 0) return 0.0;
  if (exponent === 0) return 1.0;
  if (base === 1) return 1.0;
  return portableExp(exponent * portableLn(base));
}

/** Portable cosine (degree-16 Taylor with range reduction). */
export function portableCos(x: number): number {
  const TWO_PI = 6.283185307179586;
  const HALF_PI = 1.5707963267948966;

  let v = x < 0 ? -x : x;
  if (v >= TWO_PI) v -= Math.floor(v / TWO_PI) * TWO_PI;
  if (v > PI) v = TWO_PI - v;
  const negate = v > HALF_PI;
  if (negate) v = PI - v;

  const x2 = v * v;
  const r =
    1.0 +
    x2 *
      (-1.0 / 2.0 +
        x2 *
          (1.0 / 24.0 +
            x2 *
              (-1.0 / 720.0 +
                x2 *
                  (1.0 / 40320.0 +
                    x2 *
                      (-1.0 / 3628800.0 +
                        x2 *
                          (1.0 / 479001600.0 +
                            x2 *
                              (-1.0 / 87178291200.0 +
                                x2 * (1.0 / 20922789888000.0))))))));

  return negate ? -r : r;
}

export function matvec3(m: Mat3, v: Vec3): [number, number, number] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}
