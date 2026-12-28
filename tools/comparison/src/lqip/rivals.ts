/**
 * Look for the same faults in ThumbHash and BlurHash as in ChromaHash, on every
 * everyday picture. The limits are those of `accept.ts`; the criteria are in
 * experiments/rivals.
 *
 *   node dist/lqip/rivals.js score OUT.json
 *   node dist/lqip/rivals.js judge SCORES.json
 */

import { readFileSync, writeFileSync } from "node:fs";
import { decode as decodeBlurHash, encode as encodeBlurHash } from "blurhash";
import sharp from "sharp";
import { rgbaToThumbHash, thumbHashToRGBA } from "thumbhash";
import { decodeViaRust, encodeViaRust } from "../adapters/chromahash.ts";
import { aspectFidelity } from "../aspect.ts";
import { sharded } from "../shards.ts";
import { LIMITS, faults, opaque } from "./accept.ts";
import { type Defects, defects } from "./defects.ts";
import {
  type EverydayImage,
  everydayFile,
  everydayImages,
} from "./everyday.ts";
import type { Raster } from "./metrics.ts";

/** ThumbHash accepts no larger picture. */
const THUMBHASH_INPUT = 100;
/** The size BlurHash's authors suggest decoding to. */
const BLURHASH_EDGE = 32;
/** The most detail BlurHash's documentation suggests for ordinary use. */
const BLURHASH_COMPONENTS = 4;
/** Shape error, in percent, that the criteria call visible. */
const SHAPE_LIMIT = 5;

export interface Placeholder {
  bytes: number;
  decoded: Raster;
  /** Whether the format stores the picture's shape. */
  storesShape: boolean;
}

/** Scale to a long edge, never enlarging, as an image pipeline would. */
async function resized(r: Raster, longEdge: number): Promise<Raster> {
  const { width, height } = r;
  if (Math.max(width, height) <= longEdge) return r;
  const { data, info } = await sharp(r.rgba, {
    raw: { width, height, channels: 4 },
  })
    .resize(longEdge, longEdge, { fit: "inside" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    rgba: new Uint8Array(data),
    width: info.width,
    height: info.height,
  };
}

export function chromaHash(original: Raster, tier: number): Placeholder {
  const { width, height, rgba } = original;
  const hash = encodeViaRust(width, height, rgba, "srgb", tier);
  const { w, h, rgba: out } = decodeViaRust(hash, "srgb");
  return {
    bytes: hash.length,
    decoded: { rgba: out, width: w, height: h },
    storesShape: true,
  };
}

export async function thumbHash(original: Raster): Promise<Placeholder> {
  const small = await resized(original, THUMBHASH_INPUT);
  const hash = rgbaToThumbHash(small.width, small.height, small.rgba);
  const { w, h, rgba } = thumbHashToRGBA(hash);
  return {
    bytes: hash.length,
    decoded: { rgba: new Uint8Array(rgba), width: w, height: h },
    storesShape: true,
  };
}

export async function blurHash(original: Raster): Promise<Placeholder> {
  const small = await resized(original, THUMBHASH_INPUT);
  const hash = encodeBlurHash(
    new Uint8ClampedArray(small.rgba),
    small.width,
    small.height,
    BLURHASH_COMPONENTS,
    BLURHASH_COMPONENTS,
  );
  // The hash holds no shape, so it is given the right one.
  const k = BLURHASH_EDGE / Math.max(original.width, original.height);
  const width = Math.max(1, Math.round(original.width * k));
  const height = Math.max(1, Math.round(original.height * k));
  const rgba = new Uint8Array(decodeBlurHash(hash, width, height));
  return {
    bytes: hash.length,
    decoded: { rgba, width, height },
    storesShape: false,
  };
}

interface Score extends Defects {
  bytes: number;
  /** Percent by which the stored shape is off, or null if none is stored. */
  shape: number | null;
}

interface PictureScores {
  image: string;
  content: "photo" | "graphic";
  kind: string;
  split: "tune" | "sealed";
  formats: Record<string, Score>;
}

const rounded = (v: number) => Math.round(v * 1000) / 1000;

function score(original: Raster, p: Placeholder): Score {
  const { width, height } = p.decoded;
  const shape = p.storesShape
    ? aspectFidelity(
        { kind: "declared", width, height },
        original.width,
        original.height,
      )
    : null;
  const d = defects(original, p.decoded);
  return {
    bytes: p.bytes,
    tint: rounded(d.tint),
    ripple: rounded(d.ripple),
    overall: rounded(d.overall),
    shapes: rounded(d.shapes),
    contrast: rounded(d.contrast),
    shape: shape && rounded(shape.errorPct),
  };
}

function judge(all: readonly PictureScores[]): void {
  for (const split of ["sealed", "tune"] as const) {
    const pictures = all.filter((s) => s.split === split);
    console.log(`${split}, ${pictures.length} pictures`);
    for (const format of Object.keys(pictures[0]?.formats ?? {})) {
      const rows = pictures.map((s) => s.formats[format] as Score);
      const count = (test: (s: Score) => boolean) => rows.filter(test).length;
      const stored = rows.flatMap((r) => (r.shape === null ? [] : [r.shape]));
      const shape =
        stored.length === 0
          ? "no shape stored"
          : `shape off by over ${SHAPE_LIMIT}% in ${stored.filter((v) => v > SHAPE_LIMIT).length}, worst ${Math.max(...stored).toFixed(1)}%`;
      const mean = rows.reduce((sum, r) => sum + r.bytes, 0) / rows.length;
      console.log(
        `  ${format}, ${mean.toFixed(1)} bytes: any fault ${count((s) => faults(s).length > 0)}; tint ${count((s) => s.tint > LIMITS.tint)}, ripple ${count((s) => s.ripple > LIMITS.ripple)}, overall ${count((s) => s.overall > LIMITS.overall)}; shapes lost ${count((s) => s.shapes < 0.7)}; ${shape}`,
      );
    }
  }
}

async function scorePicture(d: EverydayImage): Promise<PictureScores> {
  const original = await opaque(everydayFile(d));
  return {
    image: d.title,
    content: d.content,
    kind: d.kind,
    split: d.split,
    formats: {
      "tier 0": score(original, chromaHash(original, 0)),
      "tier 1": score(original, chromaHash(original, 1)),
      thumbhash: score(original, await thumbHash(original)),
      blurhash: score(original, await blurHash(original)),
    },
  };
}

async function main([step, file]: string[]): Promise<void> {
  if (step === "judge" && file) {
    judge(JSON.parse(readFileSync(file, "utf8")) as PictureScores[]);
  } else if (step === "score" && file) {
    const drawn = [
      ...(await everydayImages("tune")),
      ...(await everydayImages("sealed")),
    ];
    const scores = await sharded(drawn, scorePicture);
    const lines = scores.map((s) => JSON.stringify(s)).join(",\n");
    writeFileSync(file, `[\n${lines}\n]\n`);
    judge(scores);
  } else {
    throw new Error("usage: rivals.js score OUT | judge SCORES");
  }
}

if (process.argv[1] === import.meta.filename) await main(process.argv.slice(2));
