/**
 * Faults that make a placeholder wrong rather than blurry.
 *
 * Both pictures are compared at the size the hash decodes to, the original
 * averaged down to it. Neighbourhoods are measured in those pixels, because
 * that is what the blur of a small hash scales with.
 */

import { srgbToLab } from "../lab.ts";
import { type Lab, ciede2000 } from "./ciede2000.ts";
import { type Raster, averageTo, slidingRange } from "./metrics.ts";

/** How far normal blur may carry a colour, in decoded pixels. */
const REACH = 8;

/** Directions of the a*b* plane in which a colour can leave its surroundings. */
const DIRECTIONS = Array.from({ length: 16 }, (_, i) => {
  const angle = (i * Math.PI) / 8;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

export interface Defects {
  /**
   * Invented colour: how far the 99th worst percentile of pixels lies outside
   * every blend of the colours nearby, in CIELAB, with the allowance CIE94
   * makes for differences between vivid colours.
   */
  tint: number;
  /** Ripples: the same for lightness, in L*. */
  ripple: number;
  /**
   * CIEDE2000 between the average CIELAB colours of the two pictures. Average
   * light would be wrong here: a small hash loses detail that the eye still
   * sees apart, and matching its light turns dark backgrounds grey.
   */
  overall: number;
  /** Correlation of L* at 16 px: 1 when all main shapes are in place. */
  shapes: number;
  /** Spread of L* at 16 px relative to the original's: near 0 when blank. */
  contrast: number;
}

function toLab({ rgba }: Raster): Lab[] {
  return Array.from({ length: rgba.length / 4 }, (_, i) =>
    srgbToLab(rgba[i * 4] ?? 0, rgba[i * 4 + 1] ?? 0, rgba[i * 4 + 2] ?? 0),
  );
}

/** The highest value within {@link REACH} of every pixel. */
function highestNearby(plane: Float64Array, w: number, h: number) {
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = plane.subarray(y * w, (y + 1) * w);
    out.set(slidingRange(row, REACH)[1], y * w);
  }
  for (let x = 0; x < w; x++) {
    const column = Float64Array.from(
      { length: h },
      (_, y) => out[y * w + x] ?? 0,
    );
    slidingRange(column, REACH)[1].forEach((v, y) => {
      out[y * w + x] = v;
    });
  }
  return out;
}

const percentile99 = (values: number[]) => {
  const sorted = values.sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.99) - 1] ?? 0;
};

function averageLab(colours: Lab[]): Lab {
  const mean = (at: 0 | 1 | 2) =>
    colours.reduce((sum, c) => sum + c[at], 0) / colours.length;
  return [mean(0), mean(1), mean(2)];
}

/** Lightness on a 16 px grid, less its mean. */
function layout(r: Raster): number[] {
  const k = Math.min(1, 16 / Math.max(r.width, r.height));
  const size = (n: number) => Math.max(1, Math.round(n * k));
  const l = toLab(averageTo(r, size(r.width), size(r.height))).map((c) => c[0]);
  const mean = l.reduce((a, b) => a + b, 0) / l.length;
  return l.map((v) => v - mean);
}

const dot = (a: number[], b: number[]) =>
  a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);

export function defects(original: Raster, decoded: Raster): Defects {
  const { width: w, height: h } = decoded;
  const reference = averageTo(original, w, h);
  const want = toLab(reference);
  const got = toLab(decoded);
  /** Per pixel, how far `along` of the decode exceeds the most found nearby. */
  const beyond = (along: (c: Lab) => number) => {
    const limit = highestNearby(Float64Array.from(want, along), w, h);
    return got.map((c, i) => Math.max(0, along(c) - (limit[i] ?? 0)));
  };

  const colour = DIRECTIONS.map(([x, y]) => beyond((c) => c[1] * x + c[2] * y));
  const tint = got.map(
    ([, a, b], i) =>
      Math.max(...colour.map((d) => d[i] ?? 0)) /
      (1 + 0.045 * Math.hypot(a, b)),
  );
  const above = beyond((c) => c[0]);
  const below = beyond((c) => -c[0]);

  const wanted = layout(reference);
  const shown = layout(decoded);
  const [ww, ss] = [dot(wanted, wanted), dot(shown, shown)];
  return {
    tint: percentile99(tint),
    ripple: percentile99(above.map((v, i) => Math.max(v, below[i] ?? 0))),
    overall: ciede2000(averageLab(want), averageLab(got)),
    // A flat original has no shapes to lose.
    shapes: ww < 1 || ss === 0 ? 1 : dot(wanted, shown) / Math.sqrt(ww * ss),
    contrast: ww < 1 ? 1 : Math.sqrt(ss / ww),
  };
}
