/** OKLAB to 8-bit output colours (`rust/src/color.rs`, `transfer.rs`). */

import {
  type Mat3,
  type Vec3,
  clamp01,
  matvec3,
  portablePow,
  roundHalfAwayFromZero,
} from "./math.ts";

/** M2_INV: OKLAB [L, a, b] → LMS (cube-root). */
const M2_INV: Mat3 = [
  [1.0, 0.3963377774, 0.2158037573],
  [1.0, -0.1055613458, -0.0638541728],
  [1.0, -0.0894841775, -1.291485548],
];

/** M1_INV[sRGB]: LMS → linear sRGB (decoder matrix). */
const M1_INV_SRGB: Mat3 = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];

/** M1_INV[Display P3]: LMS → linear Display P3. */
const M1_INV_DISPLAY_P3: Mat3 = [
  [3.1277689869, -2.2571357957, 0.1293668089],
  [-1.0910090475, 2.4133317585, -0.3223227108],
  [-0.026010813, -0.508041326, 1.5340521389],
];

/** M1_INV[Adobe RGB]: LMS → linear Adobe RGB. */
const M1_INV_ADOBE_RGB: Mat3 = [
  [2.5540368478, -1.6219762024, 0.0679393544],
  [-1.2684380042, 2.6097574007, -0.3413193963],
  [-0.0562347471, -0.5670418342, 1.6232765812],
];

/**
 * Decode output gamut: the display target the placeholder is rendered into.
 * `Display P3` shares the sRGB transfer curve; `Adobe RGB` uses γ = 2.2.
 */
export type OutputGamut = "sRGB" | "Display P3" | "Adobe RGB";

/**
 * Refuse a gamut that a hash can't be rendered into. The type says so too, but
 * plain JavaScript can pass anything.
 */
export function assertOutputGamut(output: OutputGamut): void {
  if (!["sRGB", "Display P3", "Adobe RGB"].includes(output)) {
    throw new Error(
      `${output} is not an output gamut (use sRGB, Display P3 or Adobe RGB)`,
    );
  }
}

function m1InvFor(output: OutputGamut): Mat3 {
  switch (output) {
    case "Display P3":
      return M1_INV_DISPLAY_P3;
    case "Adobe RGB":
      return M1_INV_ADOBE_RGB;
    case "sRGB":
      return M1_INV_SRGB;
  }
}

/** sRGB gamma (linear → gamma). Per spec §12.6. */
function srgbGamma(x: number): number {
  if (x <= 0.0031308) return 12.92 * x;
  return 1.055 * portablePow(x, 1.0 / 2.4) - 0.055;
}

/** Adobe RGB gamma (linear → gamma): x^(1/2.2). Per spec §12.5. */
function adobeRgbGamma(x: number): number {
  return portablePow(x, 1.0 / 2.2);
}

/** 4096-entry gamma LUT for a transfer fn: lut[i] = γ(i/4095)·255. Per spec §12.6. */
function buildGammaLut(gamma: (x: number) => number): Uint8Array {
  const lut = new Uint8Array(4096);
  for (let i = 0; i < 4096; i++) {
    lut[i] = roundHalfAwayFromZero(clamp01(gamma(i / 4095.0)) * 255.0);
  }
  return lut;
}

// sRGB / Display P3 share the sRGB transfer; Adobe RGB uses γ = 2.2.
const SRGB_GAMMA_LUT = buildGammaLut(srgbGamma);
const ADOBE_GAMMA_LUT = buildGammaLut(adobeRgbGamma);

export function gammaLutFor(output: OutputGamut): Uint8Array {
  return output === "Adobe RGB" ? ADOBE_GAMMA_LUT : SRGB_GAMMA_LUT;
}

/** Map linear [0,1] to gamma-encoded u8 via the given LUT. Per spec §12.6. */
function linearToGamma8(x: number, lut: Uint8Array): number {
  let idx = roundHalfAwayFromZero(x * 4095.0);
  if (idx < 0) idx = 0;
  else if (idx > 4095) idx = 4095;
  return lut[idx] ?? 0;
}

/**
 * The 8-bit channels of an OKLAB colour in an output gamut. Lightness clamps
 * first; colours outside the gamut then clip per channel.
 */
export function oklabToRgb8(
  [l, a, b]: Vec3,
  output: OutputGamut,
  lut: Uint8Array,
): [number, number, number] {
  const c = matvec3(M2_INV, [clamp01(l), a, b]);
  const [r, g, bl] = matvec3(m1InvFor(output), [
    c[0] * c[0] * c[0],
    c[1] * c[1] * c[1],
    c[2] * c[2] * c[2],
  ]);
  return [
    linearToGamma8(clamp01(r), lut),
    linearToGamma8(clamp01(g), lut),
    linearToGamma8(clamp01(bl), lut),
  ];
}
