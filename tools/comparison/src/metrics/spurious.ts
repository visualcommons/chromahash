/**
 * Spurious detail: structure the decode shows and the original does not have,
 * such as ripples and stripes too faint for the ringing metric to see. Its
 * mirror, spectral deficit, is structure the original has and the decode lost.
 *
 * Both pictures are brought to one grid and transformed with a cosine
 * transform. Where the decode has more at a frequency, the excess is spurious;
 * where it has less, the gap is a deficit. Each score is the RMS of those, in
 * 8-bit levels.
 *
 * The original is averaged down to the decode's own grid, the best a
 * placeholder of that size could do, so a perfect small copy scores exactly 0
 * on both. A deficit is expected: read it as what a lower spurious score cost.
 * Neither sees detail that is present but misplaced.
 *
 * The spurious part is also split by direction, named for what a viewer sees:
 * a wave that changes along x makes vertical stripes.
 *
 * Scores compare only on a shared grid, so the grid is reported beside them.
 */

import type { LocalMetrics } from "../types.ts";

/**
 * Longest edge of the analysis grid, which bounds the cost. A larger decode is
 * averaged down first, on both sides alike, so a perfect copy still scores 0.
 */
export const SPURIOUS_MAX_EDGE = 256;

/**
 * Excesses below this are dropped, in 8-bit levels per frequency.
 *
 * Both sides pass through an 8-bit quantization before they reach us, so a
 * frequency's magnitude carries rounding noise of its own. This is the same role
 * `RING_DEAD_ZONE` plays in `local.ts` and is set the same way: one level.
 */
export const SPURIOUS_DEAD_ZONE = 1.0;

/**
 * Half-width of the diagonal band, as a fraction of a quarter turn.
 *
 * A frequency at angle `θ = atan2(cy, cx)` is diagonal when it lies within this
 * fraction of 45°. At 1/3 the three bands are equal thirds of the quadrant,
 * which is the only choice that does not privilege one of them a priori — and
 * the metric exists to ask whether the format privileges one, so the partition
 * itself must not.
 */
export const SPURIOUS_DIAGONAL_BAND = 1 / 3;

/** Spurious-detail and spectral-deficit scores, in 8-bit sRGB levels. */
export interface SpuriousScores {
  spurious: number;
  spuriousVertical: number;
  spuriousHorizontal: number;
  spuriousDiagonal: number;
  /**
   * Spectral deficit: RMS energy the reference has that the decode does not.
   * The mirror of {@link spurious}, from the same two spectra. Higher means
   * more of the original's structure is missing — which a placeholder is
   * expected to have, so it is read against `spurious` rather than alone.
   */
  deficit: number;
  spuriousGridEdge: number;
}

/**
 * Area-average one channel of an interleaved RGBA buffer onto a `dw x dh` grid,
 * rounded back to whole levels.
 *
 * Convex by construction — every output is a mean of inputs — which is the
 * property the zero case rests on. Box bounds are computed the same way on both
 * sides so that a decode already at the target grid is passed through exactly.
 *
 * The rounding is what makes the zero *exact*, and it took a failing self-check
 * to find. A real decode arrives quantized to 8 bits; an unrounded reference
 * average does not. The residue between them is not the small random noise that
 * argument assumes — on a ramp or a fine periodic pattern it is *correlated with
 * the content*, so instead of spreading thinly across the spectrum it piles into
 * a few frequencies and clears the dead zone. Measured before the fix: a
 * provably-ideal low-pass of a ramp scored up to 0.14. Quantizing both sides the
 * same way removes the asymmetry at its source rather than raising the dead zone
 * until the symptom disappears.
 */
function areaChannel(
  rgba: Uint8Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  channel: number,
): Float32Array {
  const out = new Float32Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) out[i] = rgba[i * 4 + channel] ?? 0;
  return areaPlane(out, sw, sh, dw, dh);
}

/**
 * The same area average over a plane that has already been sampled.
 *
 * Split out of {@link areaChannel} so the reference can be taken down to the
 * analysis grid by the same *route* the decode takes, which is what makes the
 * two comparable when the grid is pinned below the decode's own raster. The
 * rounding is the modelling choice: a decode is an 8-bit raster, so the ideal
 * it is judged against is what an 8-bit raster of the ideal low-pass would
 * hold, not the unquantized average. That is why an ideal low-pass scores
 * exactly zero rather than approximately zero.
 */
function areaPlane(
  src: Float32Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Float32Array {
  if (dw === sw && dh === sh) return src;
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * sh) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * sw) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / dw));
      let acc = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        const row = sy * sw;
        for (let sx = x0; sx < x1; sx++) {
          acc += src[row + sx] ?? 0;
          n++;
        }
      }
      out[y * dw + x] = n > 0 ? Math.round(acc / n) : 0;
    }
  }
  return out;
}

/**
 * Orthonormal DCT-II basis table: `table[k * n + i]` is the weight of sample `i`
 * in coefficient `k`. Orthonormal so that the coefficient magnitudes are in the
 * same units as the samples (8-bit levels) and Parseval holds, which is what
 * lets the three orientation bands recombine to the total.
 */
function cosTable(n: number): Float32Array {
  const table = new Float32Array(n * n);
  const s0 = Math.sqrt(1 / n);
  const s = Math.sqrt(2 / n);
  for (let k = 0; k < n; k++) {
    const scale = k === 0 ? s0 : s;
    for (let i = 0; i < n; i++) {
      table[k * n + i] = scale * Math.cos((Math.PI * (i + 0.5) * k) / n);
    }
  }
  return table;
}

/** Cosine tables are per-size and reused across channels, images and formats. */
const cosCache = new Map<number, Float32Array>();
function cosFor(n: number): Float32Array {
  let hit = cosCache.get(n);
  if (!hit) {
    hit = cosTable(n);
    cosCache.set(n, hit);
  }
  return hit;
}

/**
 * Separable 2-D DCT-II of a `w x h` plane. Rows first, then columns, so the cost
 * is `O(w·h·(w+h))` rather than the `O((w·h)²)` a direct evaluation would pay.
 */
function dct2(plane: Float32Array, w: number, h: number): Float32Array {
  const cx = cosFor(w);
  const cy = cosFor(h);
  const rows = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const src = y * w;
    for (let k = 0; k < w; k++) {
      let acc = 0;
      const base = k * w;
      for (let i = 0; i < w; i++)
        acc += (plane[src + i] ?? 0) * (cx[base + i] ?? 0);
      rows[src + k] = acc;
    }
  }
  const out = new Float32Array(w * h);
  for (let k = 0; k < w; k++) {
    for (let l = 0; l < h; l++) {
      let acc = 0;
      const base = l * h;
      for (let i = 0; i < h; i++)
        acc += (rows[i * w + k] ?? 0) * (cy[base + i] ?? 0);
      out[l * w + k] = acc;
    }
  }
  return out;
}

/**
 * The analysis grid: the decode's own raster, bounded by
 * {@link SPURIOUS_MAX_EDGE} and by the reference.
 *
 * The reference bound is what keeps `ideal` an *average*. `areaChannel` onto a
 * grid finer than its source degenerates to nearest-neighbour replication, which
 * is not convex, invents a staircase spectrum of its own, and would be charged to
 * the format. Above the reference's own resolution there is no ground truth to
 * compare against anyway — those frequencies are exactly the ones it cannot
 * resolve. A native-resolution render lands on equality, which passes through.
 */
function analysisGrid(
  decW: number,
  decH: number,
  refW: number,
  refH: number,
  maxEdge: number = SPURIOUS_MAX_EDGE,
): { w: number; h: number } {
  const k = Math.min(
    1,
    maxEdge / Math.max(decW, decH),
    refW / decW,
    refH / decH,
  );
  if (k >= 1) return { w: decW, h: decH };
  return {
    w: Math.max(1, Math.round(decW * k)),
    h: Math.max(1, Math.round(decH * k)),
  };
}

/**
 * The reference's transform depends only on the reference buffer and the grid,
 * and every format column in an image re-derives it — ~15 times per image for
 * the handful of distinct decode rasters a lineup produces. Memoized on the
 * buffer's identity, exactly as `local.ts` memoizes the envelope, and released
 * with the image.
 */
const idealCache = new WeakMap<Uint8Array, Map<string, Float32Array>>();

function idealSpectrum(
  refRgba: Uint8Array,
  refW: number,
  refH: number,
  decW: number,
  decH: number,
  w: number,
  h: number,
  channel: number,
): Float32Array {
  let perBuffer = idealCache.get(refRgba);
  if (!perBuffer) {
    perBuffer = new Map();
    idealCache.set(refRgba, perBuffer);
  }
  // refW/refH are in the key even though they are a function of the buffer's
  // identity today: nothing enforces that, and a caller scoring one reference at
  // two sizes would otherwise get a stale spectrum with no error. decW/decH
  // join them because the route below depends on the decode's raster, so two
  // decodes pinned to one grid from different rasters need different entries.
  const key = `${channel}:${refW}x${refH}:${decW}x${decH}:${w}x${h}`;
  const hit = perBuffer.get(key);
  if (hit) return hit;
  // The decode reaches the grid in two steps whenever the grid is pinned below
  // its raster: it is already an 8-bit raster at decW x decH, and `areaPlane`
  // averages it down and rounds again. Taking the reference there in one step
  // would compare a singly-quantized ideal against a doubly-quantized decode,
  // and the difference is not noise -- it is a floor that grows with the pin
  // ratio, so it lands hardest on exactly the high-tier arms the pin exists to
  // make comparable. A provably-ideal low-pass scored 0.008 at 32->16, 0.020 at
  // 64->32 and 0.032 at 128->64 against a null hypothesis of exactly zero.
  //
  // So the ideal takes the decode's route: reference to the decode's raster,
  // then down to the grid. When the grid *is* the decode's raster the second
  // step is the identity and this is bit-for-bit what it always was, which is
  // why no unpinned number moves.
  const viaDecode = decW <= refW && decH <= refH && (w !== decW || h !== decH);
  const plane = viaDecode
    ? areaPlane(
        areaChannel(refRgba, refW, refH, decW, decH, channel),
        decW,
        decH,
        w,
        h,
      )
    : areaChannel(refRgba, refW, refH, w, h, channel);
  const built = dct2(plane, w, h);
  perBuffer.set(key, built);
  return built;
}

/**
 * Score spurious detail between a composited reference and a composited decode.
 *
 * Both buffers must already be opaque RGBA at their own dimensions, exactly as
 * `computeRinging` expects, and for the same reason: neither metric may see
 * `upscale.ts`, whose resampler has overshoot of its own.
 *
 * Returns null when there is no raster to score, or when the grid is too small
 * for a frequency plane to mean anything — a 1x1 analysis grid has only a DC
 * term, and "energy above DC" is the whole measurement.
 */
export function computeSpurious(
  refRgba: Uint8Array,
  decRgba: Uint8Array,
  refW: number,
  refH: number,
  decW: number,
  decH: number,
  /**
   * Override the grid cap, so several decodes at *different* rasters can be
   * scored on one frequency plane.
   *
   * Both scores carry their grid with them: a tier-4 decode is judged on
   * frequencies a tier-0 decode does not have, so reading the two side by side
   * compares instruments as much as formats. §12.4 records a whole conclusion
   * withdrawn for exactly that mistake, with ringing rather than this. Pinning
   * the cap to the smallest raster in a comparison asks every arm the same
   * question — how much structure does it invent among the frequencies they can
   * all represent — which is the reading that survives being quoted.
   */
  maxEdge?: number,
): SpuriousScores | null {
  if (refW <= 0 || refH <= 0 || decW <= 0 || decH <= 0) return null;
  const { w, h } = analysisGrid(decW, decH, refW, refH, maxEdge);
  if (w * h < 2) return null;

  let sumSq = 0;
  let sumSqV = 0;
  let sumSqH = 0;
  let sumSqD = 0;
  let sumSqDeficit = 0;

  // A quarter turn is split into three equal angular bands; `diagLo`/`diagHi`
  // are the boundaries in units of the quarter turn.
  const diagLo = (0.5 - SPURIOUS_DIAGONAL_BAND / 2) * (Math.PI / 2);
  const diagHi = (0.5 + SPURIOUS_DIAGONAL_BAND / 2) * (Math.PI / 2);

  for (let c = 0; c < 3; c++) {
    const dec = dct2(areaChannel(decRgba, decW, decH, w, h, c), w, h);
    const ideal = idealSpectrum(refRgba, refW, refH, decW, decH, w, h, c);
    for (let l = 0; l < h; l++) {
      for (let k = 0; k < w; k++) {
        // DC carries the average colour, not structure. A level error there is
        // exactly what ΔE00 exists to charge for, and counting it here would
        // make a uniformly-too-bright decode read as invented texture.
        if (k === 0 && l === 0) continue;
        const i = l * w + k;
        const magDec = Math.abs(dec[i] ?? 0);
        const magIdeal = Math.abs(ideal[i] ?? 0);

        // The mirror term, taken here because both spectra are in hand: energy
        // the reference carries that the decode does not. Same dead zone, same
        // units, same exclusion of DC — so the two scores are read against each
        // other without a conversion, and an ideal low-pass scores exactly zero
        // on both.
        const missing = magIdeal - magDec - SPURIOUS_DEAD_ZONE;
        if (missing > 0) sumSqDeficit += missing * missing;

        const excess = magDec - magIdeal - SPURIOUS_DEAD_ZONE;
        if (excess <= 0) continue;
        const e2 = excess * excess;
        sumSq += e2;
        // Orientation is a property of the *physical* frequency (cx/w, cy/h),
        // not of the index pair: on a 32x21 grid the two differ by the aspect
        // ratio, and every photograph in the corpus has one. This is the same
        // measure the format's own selection order uses -- `(cx·H)² + (cy·W)²`,
        // spec §6.2 -- so a diagonal here is a diagonal there.
        //
        // theta = 0 is pure cx (vertical stripes); pi/2 is pure cy.
        const theta = Math.atan2(l * w, k * h);
        if (theta < diagLo) sumSqV += e2;
        else if (theta > diagHi) sumSqH += e2;
        else sumSqD += e2;
      }
    }
  }

  // Divided by the count of scored frequencies per channel across all three
  // channels, so the score is a per-frequency RMS and does not grow with the
  // grid. The DC term is excluded from the count as well as the sum.
  const scored = (w * h - 1) * 3;
  const rms = (sum: number) => Math.sqrt(sum / scored);

  return {
    spurious: rms(sumSq),
    spuriousVertical: rms(sumSqV),
    spuriousHorizontal: rms(sumSqH),
    spuriousDiagonal: rms(sumSqD),
    deficit: rms(sumSqDeficit),
    spuriousGridEdge: Math.max(w, h),
  };
}

/** Spurious-detail fields with every entry null — CSS formats, skipped runs. */
export const NULL_SPURIOUS: Pick<
  LocalMetrics,
  | "spurious"
  | "spuriousVertical"
  | "spuriousHorizontal"
  | "spuriousDiagonal"
  | "deficit"
  | "spuriousGridEdge"
> = {
  spurious: null,
  spuriousVertical: null,
  spuriousHorizontal: null,
  spuriousDiagonal: null,
  deficit: null,
  spuriousGridEdge: null,
};
