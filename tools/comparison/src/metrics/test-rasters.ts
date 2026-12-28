/** Rasters the metric tests are built from. */

/** Opaque RGBA from a per-pixel colour function. */
export function makeRgba(
  w: number,
  h: number,
  f: (x: number, y: number) => [number, number, number],
): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = f(x, y);
      const p = (y * w + x) * 4;
      out[p] = Math.max(0, Math.min(255, Math.round(r)));
      out[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      out[p + 3] = 255;
    }
  }
  return out;
}

/**
 * Area-average downscale — the honest model of "a decode that is merely a
 * low-pass of the reference". Convex by construction, so by the metric's
 * central property it must score zero.
 */
export function boxDownscale(
  src: Uint8Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Uint8Array {
  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * sh) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * sw) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / dw));
      const acc = [0, 0, 0];
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const p = (sy * sw + sx) * 4;
          acc[0] = (acc[0] ?? 0) + (src[p] ?? 0);
          acc[1] = (acc[1] ?? 0) + (src[p + 1] ?? 0);
          acc[2] = (acc[2] ?? 0) + (src[p + 2] ?? 0);
          n++;
        }
      }
      const p = (y * dw + x) * 4;
      out[p] = Math.round((acc[0] ?? 0) / n);
      out[p + 1] = Math.round((acc[1] ?? 0) / n);
      out[p + 2] = Math.round((acc[2] ?? 0) / n);
      out[p + 3] = 255;
    }
  }
  return out;
}

export const REF_W = 256;
export const REF_H = 256;
