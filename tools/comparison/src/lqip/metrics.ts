/**
 * Metrics for a placeholder: does it carry the picture's colour and layout,
 * and does it invent structure the picture does not have?
 *
 * Every score compares the reference with the decode *as displayed*: scaled to
 * the reference's size by {@link display}. Formats
 * with different rasters therefore answer the same question on the same grid.
 */

import { srgbToLab } from "../lab.ts";
import { type Lab, ciede2000 } from "./ciede2000.ts";

/** An opaque RGBA raster. */
export interface Raster {
  rgba: Uint8Array;
  width: number;
  height: number;
}

export const LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

export function toSrgb8(linear: number): number {
  const v =
    linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(255 * Math.min(1, Math.max(0, v)));
}

/**
 * Average a raster in linear light onto a grid of the given long edge, with
 * fractional coverage at cell borders. Never enlarges.
 */
export function shrink(src: Raster, longEdge: number): Raster {
  const k = longEdge / Math.max(src.width, src.height);
  if (k >= 1) return src;
  const width = Math.max(1, Math.round(src.width * k));
  const height = Math.max(1, Math.round(src.height * k));
  return averageTo(src, width, height);
}

/** Average a raster in linear light onto a grid no larger than itself. */
export function averageTo(src: Raster, width: number, height: number): Raster {
  const rows = new Float64Array(width * src.height * 3);
  for (let x = 0; x < width; x++) {
    const from = (x * src.width) / width;
    const to = ((x + 1) * src.width) / width;
    for (let sx = Math.floor(from); sx < Math.ceil(to); sx++) {
      const weight = (Math.min(to, sx + 1) - Math.max(from, sx)) / (to - from);
      for (let y = 0; y < src.height; y++) {
        for (let c = 0; c < 3; c++) {
          const i = (y * width + x) * 3 + c;
          const level = src.rgba[(y * src.width + sx) * 4 + c] ?? 0;
          rows[i] = (rows[i] ?? 0) + weight * (LINEAR[level] ?? 0);
        }
      }
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  const cell = new Float64Array(width * 3);
  for (let y = 0; y < height; y++) {
    cell.fill(0);
    const from = (y * src.height) / height;
    const to = ((y + 1) * src.height) / height;
    for (let sy = Math.floor(from); sy < Math.ceil(to); sy++) {
      const weight = (Math.min(to, sy + 1) - Math.max(from, sy)) / (to - from);
      for (let i = 0; i < cell.length; i++) {
        cell[i] = (cell[i] ?? 0) + weight * (rows[sy * width * 3 + i] ?? 0);
      }
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) rgba[o + c] = toSrgb8(cell[x * 3 + c] ?? 0);
      rgba[o + 3] = 255;
    }
  }
  return { rgba, width, height };
}

/**
 * A decode as displayed at `width` x `height`: bilinear, in gamma space, as a
 * browser's smooth scaling does it. Bilinear output never leaves the range of
 * its inputs. The harness's shared upscaler (upscale.ts) overshoots a hard edge
 * by about 7%, which would charge the format for the resampler's halo.
 */
export function display(src: Raster, width: number, height: number): Raster {
  const rgba = new Uint8Array(width * height * 4);
  const axis = (n: number, from: number) =>
    Array.from({ length: n }, (_, i) => {
      const p = Math.min(from - 1, Math.max(0, ((i + 0.5) * from) / n - 0.5));
      const lo = Math.floor(p);
      return { lo, hi: Math.min(from - 1, lo + 1), t: p - lo };
    });
  const xs = axis(width, src.width);
  const ys = axis(height, src.height);
  let o = 0;
  for (const y of ys) {
    const top = y.lo * src.width;
    const bottom = y.hi * src.width;
    for (const x of xs) {
      for (let c = 0; c < 3; c++) {
        const at = (i: number) => src.rgba[i * 4 + c] ?? 0;
        const a = at(top + x.lo) * (1 - x.t) + at(top + x.hi) * x.t;
        const b = at(bottom + x.lo) * (1 - x.t) + at(bottom + x.hi) * x.t;
        rgba[o++] = Math.round(a * (1 - y.t) + b * y.t);
      }
      rgba[o++] = 255;
    }
  }
  return { rgba, width, height };
}

/** Remember what is derived from a raster: one reference meets many decodes. */
function perRaster<K, V>(derive: (r: Raster, key: K) => V) {
  const known = new WeakMap<Raster, Map<K, V>>();
  return (r: Raster, key: K): V => {
    let values = known.get(r);
    if (!values) {
      values = new Map();
      known.set(r, values);
    }
    let value = values.get(key);
    if (value === undefined) {
      value = derive(r, key);
      values.set(key, value);
    }
    return value;
  };
}

function sameSize(a: Raster, b: Raster): void {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(
      `rasters differ in size: ${a.width}x${a.height} and ${b.width}x${b.height}`,
    );
  }
}

/** A raster averaged down to a long edge, in CIELAB. */
function labGrid(r: Raster, longEdge: number): Lab[] {
  const { rgba } = shrink(r, longEdge);
  return Array.from({ length: rgba.length / 4 }, (_, i) =>
    srgbToLab(rgba[i * 4] ?? 0, rgba[i * 4 + 1] ?? 0, rgba[i * 4 + 2] ?? 0),
  );
}

const referenceLab = perRaster(labGrid);

/** Mean CIEDE2000 after both pictures are averaged down to `longEdge`. */
export function blurredDeltaE(
  reference: Raster,
  displayed: Raster,
  longEdge: number,
): number {
  sameSize(reference, displayed);
  const a = referenceLab(reference, longEdge);
  const b = labGrid(displayed, longEdge);
  let sum = 0;
  for (const [i, lab] of a.entries()) sum += ciede2000(lab, b[i] as Lab);
  return sum / a.length;
}

/** Long edge of the grid {@link falseStructure} is measured on. */
const STRUCTURE_EDGE = 256;

/**
 * Half-width, in cells of that grid, of the neighbourhood a decode may take
 * its levels from. 16 cells is the reach of one pixel of a 32 px placeholder
 * under the display upscaler, so blurring down to that raster is free.
 */
const STRUCTURE_REACH = 16;

/** Minimum and maximum over a sliding window of one line, in linear time. */
export function slidingRange(
  line: Float64Array,
  reach: number,
): [Float64Array, Float64Array] {
  const n = line.length;
  const extreme = (sign: 1 | -1) => {
    const out = new Float64Array(n);
    const queue: number[] = [];
    let head = 0;
    const at = (i: number) => sign * (line[i] ?? 0);
    for (let i = 0; i < n + reach; i++) {
      if (i < n) {
        while (
          queue.length > head &&
          at(queue[queue.length - 1] ?? 0) >= at(i)
        ) {
          queue.pop();
        }
        queue.push(i);
      }
      const centre = i - reach;
      if (centre < 0) continue;
      while ((queue[head] ?? 0) < centre - reach) head++;
      out[centre] = line[queue[head] ?? 0] ?? 0;
    }
    return out;
  };
  return [extreme(1), extreme(-1)];
}

/** Lowest and highest level near each cell, for one channel of a raster. */
function nearbyLevels(
  r: Raster,
  channel: number,
): [Float64Array, Float64Array] {
  const { rgba, width: w, height: h } = shrink(r, STRUCTURE_EDGE);
  const lo = new Float64Array(w * h);
  const hi = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = Float64Array.from(
      { length: w },
      (_, x) => rgba[(y * w + x) * 4 + channel] ?? 0,
    );
    const [a, b] = slidingRange(row, STRUCTURE_REACH);
    lo.set(a, y * w);
    hi.set(b, y * w);
  }
  for (let x = 0; x < w; x++) {
    const column = (plane: Float64Array) =>
      Float64Array.from({ length: h }, (_, y) => plane[y * w + x] ?? 0);
    const [a] = slidingRange(column(lo), STRUCTURE_REACH);
    const [, b] = slidingRange(column(hi), STRUCTURE_REACH);
    for (let y = 0; y < h; y++) {
      lo[y * w + x] = a[y] ?? 0;
      hi[y * w + x] = b[y] ?? 0;
    }
  }
  return [lo, hi];
}

const referenceLevels = perRaster(nearbyLevels);

/**
 * How far the displayed decode leaves the range of levels the reference holds
 * nearby: RMS over pixels and channels, in 8-bit levels.
 *
 * A blur is a weighted mean of nearby levels, so it cannot leave that range. A
 * halo beside a hard edge, or a ripple across a flat area, does. This replaces
 * `computeSpurious` (metrics/spurious.ts) for judging hard edges: that
 * score compares spectral magnitudes, which a truncated cosine series never
 * exceeds, so it rates pure ringing cleaner than an honest blur.
 *
 * Blind spot: in dense texture every level is already present nearby, so
 * false structure there scores zero.
 */
export function falseStructure(reference: Raster, displayed: Raster): number {
  sameSize(reference, displayed);
  const dec = shrink(displayed, STRUCTURE_EDGE).rgba;
  let sum = 0;
  for (let c = 0; c < 3; c++) {
    const [lo, hi] = referenceLevels(reference, c);
    for (let i = 0; i < lo.length; i++) {
      const v = dec[i * 4 + c] ?? 0;
      const over = Math.max(0, v - (hi[i] ?? 0), (lo[i] ?? 0) - v);
      sum += over * over;
    }
  }
  return Math.sqrt(sum / ((dec.length / 4) * 3));
}
