/**
 * Decoding in plain TypeScript, with no WebAssembly to load: for server-side
 * rendering and the first paint in a browser.
 *
 * This is a second implementation of the Rust decoder, bit for bit the same.
 * `decode.test.ts` holds it to the WebAssembly build over the spec vectors and
 * random hashes. Encoding is in `./index`.
 */

import {
  type OutputGamut,
  assertOutputGamut,
  gammaLutFor,
  oklabToRgb8,
} from "./color.ts";
import {
  type AcField,
  type BitReader,
  type Level,
  acLayout,
  assertHash,
  readAspect,
  readHasAlpha,
  readHeader,
  readTier,
} from "./header.ts";
import {
  PI,
  clamp01,
  portableCos,
  portablePow,
  roundHalfAwayFromZero,
  signum,
} from "./math.ts";
import { type Frequency, decodeOutputSize, selectionOrder } from "./select.ts";

export type { OutputGamut } from "./color.ts";

/** µ-law parameter of luma and alpha codes, and of chroma codes. */
const MU_L = 5.0;
const MU_C = 8.0;

/** The value in [-1, 1] of every code of one width (spec §7.3). */
function muLawValues(bits: number, mu: number): number[] {
  const top = (1 << bits) - 2;
  return Array.from({ length: 1 << bits }, (_, code) => {
    const c = (Math.min(code, top) / top) * 2.0 - 1.0;
    return (signum(c) * (portablePow(1.0 + mu, Math.abs(c)) - 1.0)) / mu;
  });
}

/** One term of a channel's cosine sum. */
interface Term {
  readonly value: number;
  readonly cx: number;
  readonly cy: number;
}

interface Channel {
  readonly dc: number;
  readonly terms: readonly Term[];
}

/**
 * Read a channel's codes, keeping the frequencies a `w` × `h` raster can show.
 * A smaller render is then a softer picture and not an aliased one.
 */
function readChannel(
  rest: BitReader,
  { count, bits }: AcField,
  mu: number,
  { dc, scale }: Level,
  order: readonly Frequency[],
  [w, h]: readonly [number, number],
): Channel {
  const values = muLawValues(bits, mu);
  const terms: Term[] = [];
  for (const [cx, cy] of order.slice(0, count)) {
    const value = (values[rest.take(bits)] ?? 0) * scale;
    if (cx < w && cy < h) terms.push({ value, cx, cy });
  }
  return { dc, terms };
}

/** `cos(π/dim · freq · (pos + 0.5))`, a row of `dim` per frequency. */
function cosTable(dim: number, freqs: number): Float64Array {
  const table = new Float64Array(dim * freqs);
  for (let freq = 0; freq < freqs; freq++) {
    for (let pos = 0; pos < dim; pos++) {
      table[freq * dim + pos] = portableCos((PI / dim) * freq * (pos + 0.5));
    }
  }
  return table;
}

/** Render a validated hash at `w` × `h` (spec §11). */
function render(
  hash: Uint8Array,
  w: number,
  h: number,
  output: OutputGamut,
): Uint8Array {
  const tier = readTier(hash);
  const layout = acLayout(tier, readHasAlpha(hash));
  const need = Math.max(layout.l.count, layout.c.count, layout.alpha.count);
  const order = selectionOrder(readAspect(hash), tier, need);
  const { l, a, b, alpha, rest } = readHeader(hash);

  const read = (field: AcField, mu: number, level: Level) =>
    readChannel(rest, field, mu, level, order, [w, h]);
  // In the order the codes are stored.
  const lCh = read(layout.l, MU_L, l);
  const aCh = read(layout.c, MU_C, a);
  const bCh = read(layout.c, MU_C, b);
  const alphaCh = alpha && read(layout.alpha, MU_L, alpha);

  const maxCx = Math.max(...order.map(([cx]) => cx));
  const maxCy = Math.max(...order.map(([, cy]) => cy));
  const cosX = cosTable(w, Math.min(maxCx + 1, w));
  const cosY = cosTable(h, Math.min(maxCy + 1, h));
  // The factors stay separate and in this order, so that every implementation
  // rounds the same way (spec §12.6).
  const at = ({ dc, terms }: Channel, x: number, y: number): number => {
    let sum = dc;
    for (const { value, cx, cy } of terms) {
      const fx = cosX[cx * w + x] ?? 0;
      const fy = cosY[cy * h + y] ?? 0;
      sum += value * fx * fy * (cx > 0 ? 2.0 : 1.0) * (cy > 0 ? 2.0 : 1.0);
    }
    return sum;
  };

  const lut = gammaLutFor(output);
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const lab = [at(lCh, x, y), at(aCh, x, y), at(bCh, x, y)] as const;
      const opacity = alphaCh ? at(alphaCh, x, y) : 1.0;
      const i = (y * w + x) * 4;
      rgba.set(oklabToRgb8(lab, output, lut), i);
      rgba[i + 3] = roundHalfAwayFromZero(255.0 * clamp01(opacity));
    }
  }
  return rgba;
}

/** A decoded RGBA image (at most 64×64 px). Row-major, 4 bytes/pixel. */
export interface DecodedImage {
  w: number;
  h: number;
  rgba: Uint8Array;
}

/** An RGBA color as 0–255 integers. */
export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Decode a ChromaHash into an sRGB RGBA image. */
export function decode(hash: Uint8Array): DecodedImage {
  return decodeTo(hash, "sRGB");
}

/**
 * Decode a ChromaHash into an RGBA image in the given output gamut
 * (`sRGB`, `Display P3`, or `Adobe RGB`). Wide-gamut colors render at full
 * saturation when the target gamut can represent them, clipped otherwise.
 * Any other gamut throws.
 */
export function decodeTo(hash: Uint8Array, output: OutputGamut): DecodedImage {
  assertHash(hash);
  assertOutputGamut(output);
  const [w, h] = decodeOutputSize(readAspect(hash), readTier(hash));
  return { w, h, rgba: render(hash, w, h, output) };
}

/**
 * Decode a ChromaHash into an sRGB RGBA image, capped at the given max
 * dimensions. Useful when the natural decoded size would exceed the source.
 */
export function decodeCapped(
  hash: Uint8Array,
  maxWidth: number,
  maxHeight: number,
): DecodedImage {
  return decodeCappedTo(hash, maxWidth, maxHeight, "sRGB");
}

/** Capped decode (see {@link decodeCapped}) in the given output gamut. */
export function decodeCappedTo(
  hash: Uint8Array,
  maxWidth: number,
  maxHeight: number,
  output: OutputGamut,
): DecodedImage {
  assertHash(hash);
  assertOutputGamut(output);
  const [natW, natH] = decodeOutputSize(readAspect(hash), readTier(hash));
  const w = Math.min(natW, maxWidth);
  const h = Math.min(natH, maxHeight);
  return { w, h, rgba: render(hash, w, h, output) };
}

/** The mean colour and opacity, without a render. */
export function averageColor(hash: Uint8Array): RgbaColor {
  assertHash(hash);
  const { l, a, b, alpha } = readHeader(hash);
  const [r, g, bl] = oklabToRgb8(
    [l.dc, a.dc, b.dc],
    "sRGB",
    gammaLutFor("sRGB"),
  );
  const opacity = roundHalfAwayFromZero(255.0 * clamp01(alpha?.dc ?? 1.0));
  return { r, g, b: bl, a: opacity };
}

export {
  COMPACT_TIER,
  DEFAULT_TIER,
  isVersionSupported,
  MAX_TIER,
} from "./header.ts";
