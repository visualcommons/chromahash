/**
 * How much of a picture is hard edge: text, line art, silhouettes, windows.
 *
 * The corpus `detail` covariate averages all local contrast, so it cannot tell
 * an edge from grass or film grain. This counts only clean steps: a large jump
 * in lightness between two pixels with little change on either side of it.
 */

import { srgbToLab } from "../corpus-covariates.ts";
import type { Raster } from "./metrics.ts";

/** Lightness (L*) a step must cross. */
export const STEP = 20;
/** Pixels on each side of the step that must be calm. */
const SHOULDER = 3;
/** Share of the step that either shoulder may vary by. */
const CALM = 0.25;

/** Fraction of pixels that sit on a hard edge, across or down. */
export function hardEdgeShare(r: Raster): number {
  const { width: w, height: h, rgba } = r;
  const L = Float64Array.from(
    { length: w * h },
    (_, i) =>
      srgbToLab(
        rgba[i * 4] ?? 0,
        rgba[i * 4 + 1] ?? 0,
        rgba[i * 4 + 2] ?? 0,
      )[0],
  );
  const onEdge = new Uint8Array(w * h);
  const range = (from: number, stride: number) => {
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < SHOULDER; k++) {
      const v = L[from + k * stride] ?? 0;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return { lo, hi };
  };
  // One pixel of transition is allowed, since a scaled edge has one.
  const scan = (
    n: number,
    lines: number,
    stride: number,
    lineStride: number,
  ) => {
    for (let line = 0; line < lines; line++) {
      for (let i = SHOULDER; i + SHOULDER < n; i++) {
        const at = line * lineStride + i * stride;
        const a = range(at - SHOULDER * stride, stride);
        const b = range(at + stride, stride);
        const step = Math.max(b.lo - a.hi, a.lo - b.hi);
        const calm = Math.max(a.hi - a.lo, b.hi - b.lo) <= CALM * step;
        if (step >= STEP && calm) onEdge[at] = 1;
      }
    }
  };
  scan(w, h, 1, w);
  scan(h, w, w, 1);
  return onEdge.reduce((sum, v) => sum + v, 0) / onEdge.length;
}
