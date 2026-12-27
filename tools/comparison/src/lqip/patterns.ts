/**
 * Generated hard-edged pictures, and ways to damage them that are known in
 * advance. They check the metrics; no format is ever chosen on them.
 */

import type { Raster } from "./metrics.ts";

const W = 512;
const H = 384;

function draw(level: (x: number, y: number) => number): Raster {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = Math.round(255 * level(x, y));
      rgba.set([v, v, v, 255], (y * W + x) * 4);
    }
  }
  return { rgba, width: W, height: H };
}

export const PATTERNS: Readonly<Record<string, Raster>> = {
  "vertical edge": draw((x) => (x < 200 ? 0.15 : 0.85)),
  "horizontal edge": draw((_, y) => (y < 150 ? 0.85 : 0.15)),
  "diagonal edge": draw((x, y) => (x + 1.3 * y < 480 ? 0.15 : 0.85)),
  disc: draw((x, y) => (Math.hypot(x - 230, y - 180) < 110 ? 0.85 : 0.15)),
  window: draw((x, y) =>
    x > 60 && x < 430 && y > 50 && y < 320 && !(y > 80 && y < 86) ? 0.85 : 0.15,
  ),
  "wide stripes": draw((x) => (Math.floor(x / 43) % 2 ? 0.8 : 0.2)),
  checkerboard: draw((x, y) =>
    (Math.floor(x / 61) + Math.floor(y / 61)) % 2 ? 0.8 : 0.2,
  ),
  "text-like bars": draw((x, y) =>
    y % 40 < 14 && (x * 7919 + Math.floor(y / 40) * 104729) % 97 < 45
      ? 0.1
      : 0.9,
  ),
  "flat grey": draw(() => 0.5),
};

/** Keep only the cosine terms below `keep` cycles on the long edge. */
export function truncateSeries(src: Raster, keep: number): Float64Array {
  const { width: w, height: h } = src;
  const basis = (n: number, terms: number) =>
    Array.from({ length: terms }, (_, k) =>
      Float64Array.from(
        { length: n },
        (_, i) =>
          Math.sqrt((k === 0 ? 1 : 2) / n) *
          Math.cos((Math.PI * (i + 0.5) * k) / n),
      ),
    );
  const bx = basis(w, keep);
  const by = basis(h, Math.max(1, Math.round((keep * h) / w)));
  const half = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (const b of bx) {
      let c = 0;
      for (let x = 0; x < w; x++)
        c += (src.rgba[(y * w + x) * 4] ?? 0) * (b[x] ?? 0);
      for (let x = 0; x < w; x++) {
        half[y * w + x] = (half[y * w + x] ?? 0) + c * (b[x] ?? 0);
      }
    }
  }
  const out = new Float64Array(w * h);
  for (let x = 0; x < w; x++) {
    for (const b of by) {
      let c = 0;
      for (let y = 0; y < h; y++) c += (half[y * w + x] ?? 0) * (b[y] ?? 0);
      for (let y = 0; y < h; y++) {
        out[y * w + x] = (out[y * w + x] ?? 0) + c * (b[y] ?? 0);
      }
    }
  }
  return out;
}

/** `base` moved a fraction `amount` of the way toward the grey levels `to`. */
export function blend(base: Raster, to: Float64Array, amount: number): Raster {
  const rgba = new Uint8Array(base.rgba.length);
  for (let i = 0; i < to.length; i++) {
    const from = base.rgba[i * 4] ?? 0;
    const v = Math.min(
      255,
      Math.max(0, Math.round(from + amount * ((to[i] ?? 0) - from))),
    );
    rgba.set([v, v, v, 255], i * 4);
  }
  return { rgba, width: base.width, height: base.height };
}
