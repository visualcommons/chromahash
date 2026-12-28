/**
 * Score quality tiers against real codecs of the same size, as placeholders.
 *
 * Both sides get their best case: each encodes from the 512 px reference and is
 * judged at its natural size, and a codec picks the size and quality that suit
 * each picture among the files that fit the tier's bytes.
 *
 *   node dist/lqip/score.js --corpus photo|graphic
 *                           --split tune[,tune2][,sealed4]
 *                                   [,everyday][,everyday-sealed]
 *                           --shard I/N --out FILE [--max-images N]
 *                           [--bare]   codecs without their headers
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { decodeViaRust, encodeViaRust } from "../adapters/chromahash.ts";
import { ensurePins, pinPath, pins } from "../corpus.ts";
import { loadImage } from "../image-loader.ts";
import { type BareCodec, encodeJpeg, packJpeg, packWebp } from "./bare.ts";
import { localFile, sealedImages } from "./draw.ts";
import { everydayFile, everydayImages } from "./everyday.ts";
import {
  type Raster,
  blurredDeltaE,
  display,
  falseStructure,
  shrink,
} from "./metrics.ts";

/** Grids the blurred colour difference is read on. */
export const BLUR_EDGES = [16, 32, 64] as const;

/** Long edges a codec thumbnail may take. */
const CODEC_EDGES = [8, 12, 16, 24, 32, 48, 64, 96, 128] as const;

const CODECS = ["webp", "avif", "jpeg"] as const;
const BARE_CODECS = ["bare webp", "bare jpeg"] as const;
type Codec = (typeof CODECS)[number] | BareCodec;

/** A file a codec made, and how many bytes of it must be stored. */
interface Encoded {
  file: Buffer;
  bytes: number;
}

export const ARMS = [
  { name: "tier 0", tier: 0 },
  { name: "tier 1", tier: 1 },
  { name: "tier 2", tier: 2 },
] as const;

export interface Scores {
  bytes: number;
  /** Mean CIEDE2000 on each of {@link BLUR_EDGES}. */
  blurred: number[];
  falseStructure: number;
}

export interface ImageScores {
  image: string;
  /** Scores by contender: an arm's name, or `<codec> <= <tier's name>`. */
  scores: Record<string, Scores | null>;
  /**
   * Blurred scores of each codec at every size that fits, by contender and
   * long edge: what a pipeline gets that fixes one size for all pictures.
   */
  fixedSize: Record<string, Record<string, number[]>>;
  /** Blurred scores of a lossless thumbnail, by long edge. */
  ideal: Record<string, number[]>;
}

/** A codec's file, before the costlier score only a winner needs. */
export interface Candidate {
  decoded: Raster;
  bytes: number;
  blurred: number[];
}

function blurredScores(reference: Raster, shown: Raster): number[] {
  return BLUR_EDGES.map((e) => blurredDeltaE(reference, shown, e));
}

function score(reference: Raster, decoded: Raster, bytes: number): Scores {
  const shown = display(decoded, reference.width, reference.height);
  return {
    bytes,
    blurred: blurredScores(reference, shown),
    falseStructure: falseStructure(reference, shown),
  };
}

function chromahash(reference: Raster, tier: number): Scores {
  const { width, height, rgba } = reference;
  const hash = encodeViaRust(width, height, rgba, "srgb", tier);
  const out = decodeViaRust(hash, "srgb");
  const decoded = { rgba: out.rgba, width: out.w, height: out.h };
  return score(reference, decoded, hash.length);
}

/** Thumbnails of every size a codec may use, by long edge. */
export function thumbnails(reference: Raster): Map<number, Raster> {
  const longEdge = Math.max(reference.width, reference.height);
  return new Map(
    CODEC_EDGES.filter((e) => e <= longEdge).map((e) => [
      e,
      shrink(reference, e),
    ]),
  );
}

/** Every file one codec makes of a picture, encoded and scored once each. */
export class CodecFiles {
  private readonly files = new Map<string, Promise<Encoded>>();
  private readonly scored = new Map<string, Promise<Candidate>>();

  constructor(
    private readonly reference: Raster,
    private readonly codec: Codec,
    private readonly thumbs: Map<number, Raster>,
  ) {}

  private async run(edge: number, quality: number): Promise<Encoded> {
    const t = this.thumbs.get(edge) as Raster;
    if (this.codec === "bare jpeg") {
      const file = await encodeJpeg(t, quality);
      const packed = packJpeg(file, t.width, t.height, quality);
      return { file, bytes: packed.length };
    }
    const image = sharp(t.rgba, {
      raw: { width: t.width, height: t.height, channels: 4 },
    }).removeAlpha();
    const file = await (this.codec === "avif"
      ? image.avif({ quality })
      : this.codec === "jpeg"
        ? image.jpeg({ quality, mozjpeg: true })
        : image.webp({ quality, effort: 6 })
    ).toBuffer();
    if (this.codec !== "bare webp") return { file, bytes: file.length };
    return { file, bytes: packWebp(file)?.length ?? Number.POSITIVE_INFINITY };
  }

  private encode(edge: number, quality: number): Promise<Encoded> {
    const key = `${edge}:${quality}`;
    let file = this.files.get(key);
    if (!file) {
      file = this.run(edge, quality);
      this.files.set(key, file);
    }
    return file;
  }

  private async largestFit(
    edge: number,
    budget: number,
  ): Promise<number | null> {
    if ((await this.encode(edge, 1)).bytes > budget) return null;
    let lo = 1;
    let hi = 101;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((await this.encode(edge, mid)).bytes <= budget) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  private judge(edge: number, quality: number): Promise<Candidate> {
    const key = `${edge}:${quality}`;
    let result = this.scored.get(key);
    if (!result) {
      result = this.encode(edge, quality).then(async ({ file, bytes }) => {
        const { data, info } = await sharp(file)
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const decoded = {
          rgba: new Uint8Array(data),
          width: info.width,
          height: info.height,
        };
        const { width, height } = this.reference;
        const blurred = blurredScores(
          this.reference,
          display(decoded, width, height),
        );
        return { decoded, bytes, blurred };
      });
      this.scored.set(key, result);
    }
    return result;
  }

  /**
   * The file within `budget` with the lowest mean blurred difference, and the
   * blurred scores of the best file at each size.
   */
  async best(
    budget: number,
  ): Promise<{ best: Candidate | null; bySize: Record<string, number[]> }> {
    let best: Candidate | null = null;
    const bySize: Record<string, number[]> = {};
    const total = (c: Candidate) => c.blurred.reduce((a, b) => a + b, 0);
    for (const edge of this.thumbs.keys()) {
      const quality = await this.largestFit(edge, budget);
      if (quality === null) continue;
      const c = await this.judge(edge, quality);
      bySize[edge] = c.blurred;
      if (best === null || total(c) < total(best)) best = c;
    }
    return { best, bySize };
  }
}

export async function scoreImage(
  image: string,
  reference: Raster,
  codecs: readonly Codec[] = CODECS,
): Promise<ImageScores> {
  const scores: ImageScores["scores"] = {};
  for (const arm of ARMS) {
    scores[arm.name] = chromahash(reference, arm.tier);
  }
  const thumbs = thumbnails(reference);
  const fixedSize: ImageScores["fixedSize"] = {};
  for (const codec of codecs) {
    const files = new CodecFiles(reference, codec, thumbs);
    for (const arm of ARMS) {
      const budget = scores[arm.name]?.bytes ?? 0;
      const contender = `${codec} <= ${arm.name}`;
      const { best, bySize } = await files.best(budget);
      scores[contender] = best && score(reference, best.decoded, best.bytes);
      fixedSize[contender] = bySize;
    }
  }
  const ideal: ImageScores["ideal"] = {};
  for (const [edge, t] of thumbs) {
    const shown = display(t, reference.width, reference.height);
    ideal[edge] = blurredScores(reference, shown);
  }
  return { image, scores, fixedSize, ideal };
}

interface ImageFile {
  file: string;
  name: string;
}

/** The pictures of one kind in the named splits. */
async function filesOf(
  content: "photo" | "graphic",
  splits: string[],
): Promise<ImageFile[]> {
  const sets = content === "photo" ? (["photo", "kodak"] as const) : [content];
  const files: ImageFile[] = [];
  for (const split of splits) {
    if (split === "sealed4") {
      for (const d of await sealedImages()) {
        if (d.content !== content) continue;
        files.push({ file: localFile(d), name: `${d.kind}/${d.title}` });
      }
    } else if (split === "everyday" || split === "everyday-sealed") {
      const half = split === "everyday" ? "tune" : "sealed";
      for (const d of await everydayImages(half)) {
        if (d.content !== content) continue;
        files.push({ file: everydayFile(d), name: `${d.kind}/${d.title}` });
      }
    } else if (split === "tune" || split === "tune2") {
      for (const set of sets) {
        const wanted = pins(set).filter((p) => p.split === split);
        await ensurePins(
          set,
          wanted.map((p) => p.label),
        );
        for (const p of wanted) {
          files.push({ file: pinPath(set, p), name: p.label });
        }
      }
    } else {
      throw new Error(
        "--split takes tune, tune2, sealed4, everyday or everyday-sealed",
      );
    }
  }
  return files;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      corpus: { type: "string", default: "photo" },
      split: { type: "string", default: "tune" },
      shard: { type: "string", default: "0/1" },
      out: { type: "string" },
      "max-images": { type: "string" },
      bare: { type: "boolean", default: false },
    },
  });
  if (!values.out) throw new Error("--out is required");
  const corpus = values.corpus;
  if (corpus !== "photo" && corpus !== "graphic") {
    throw new Error(`--corpus ${corpus}: expected photo or graphic`);
  }
  const [shard = 0, shards = 1] = values.shard.split("/").map(Number);
  const listed = await filesOf(corpus, values.split.split(","));
  const files = listed
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .slice(0, values["max-images"] ? Number(values["max-images"]) : undefined)
    .filter((_, i) => i % shards === shard);

  // Saved after every picture, so an interrupted run carries on from there.
  const results: ImageScores[] = existsSync(values.out)
    ? (JSON.parse(readFileSync(values.out, "utf8")) as ImageScores[])
    : [];
  const done = new Set(results.map((r) => r.image));
  for (const { file, name } of files) {
    if (done.has(name)) continue;
    const started = Date.now();
    const image = await loadImage(file);
    // Judged opaque, over white, like every format that has no alpha.
    const flat = await sharp(image.referenceRgba, {
      raw: {
        width: image.referenceWidth,
        height: image.referenceHeight,
        channels: 4,
      },
    })
      .flatten({ background: "#ffffff" })
      .ensureAlpha()
      .raw()
      .toBuffer();
    results.push(
      await scoreImage(
        name,
        {
          rgba: new Uint8Array(flat),
          width: image.referenceWidth,
          height: image.referenceHeight,
        },
        values.bare ? BARE_CODECS : CODECS,
      ),
    );
    console.error(`${name} ${((Date.now() - started) / 1000).toFixed(1)} s`);
    // Renamed into place, so a kill mid-write cannot leave half a file.
    writeFileSync(`${values.out}.part`, `${JSON.stringify(results)}\n`);
    renameSync(`${values.out}.part`, values.out);
  }
}

if (process.argv[1] === import.meta.filename) await main();
