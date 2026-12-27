/**
 * Score quality tiers against real codecs of the same size, as placeholders.
 *
 * Both sides get their best case: each encodes from the 512 px reference and is
 * judged at its natural size, and a codec picks the size and quality that suit
 * each picture among the files that fit the tier's bytes.
 *
 *   node dist/lqip/score.js --corpus photo|graphic --split tune[,tune2]|sealed4
 *                           --shard I/N --out FILE [--max-images N]
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import {
  RUST_CLI,
  decodeViaRust,
  encodeViaRust,
} from "../adapters/chromahash.ts";
import {
  type CorpusSet,
  type CorpusSplit,
  inCorpus,
  inSplit,
} from "../corpus.ts";
import { loadImage } from "../image-loader.ts";
import { localFile, sealedImages } from "./draw.ts";
import {
  type Raster,
  blurredDeltaE,
  display,
  falseStructure,
  shrink,
} from "./metrics.ts";

const RECORD = path.resolve(
  import.meta.dirname,
  "../../../../experiments/large-tiers/Experiment.pkl",
);
const FIXTURES = path.resolve(import.meta.dirname, "../../fixtures");

/** Grids the blurred colour difference is read on. */
export const BLUR_EDGES = [16, 32, 64] as const;

/** Long edges a codec thumbnail may take. */
const CODEC_EDGES = [8, 12, 16, 24, 32, 48, 64, 96, 128] as const;

const CODECS = ["webp", "avif", "jpeg"] as const;
type Codec = (typeof CODECS)[number];

export const ARMS = [
  { name: "tier 2", tier: 2, tune: "" },
  { name: "tier 3", tier: 3, tune: "" },
  {
    name: "tier 3, no coder",
    tier: 3,
    tune: "ac_coder=0 l1_up=26:5 c_up=9:4",
  },
  { name: "tier 4", tier: 4, tune: "" },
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
interface Candidate {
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

function chromahash(reference: Raster, tier: number, tune: string): Scores {
  const { width, height, rgba } = reference;
  const knobs = tune === "" ? undefined : tune;
  const hash = encodeViaRust(
    RUST_CLI,
    width,
    height,
    rgba,
    "srgb",
    tier,
    knobs,
  );
  const out = decodeViaRust(
    RUST_CLI,
    hash,
    "srgb",
    undefined,
    undefined,
    knobs,
  );
  const decoded = { rgba: out.rgba, width: out.w, height: out.h };
  return score(reference, decoded, hash.length);
}

/** Every file one codec makes of a picture, encoded and scored once each. */
class CodecFiles {
  private readonly files = new Map<string, Promise<Buffer>>();
  private readonly scored = new Map<string, Promise<Candidate>>();

  constructor(
    private readonly reference: Raster,
    private readonly codec: Codec,
    private readonly thumbs: Map<number, Raster>,
  ) {}

  private encode(edge: number, quality: number): Promise<Buffer> {
    const key = `${edge}:${quality}`;
    let file = this.files.get(key);
    if (!file) {
      const t = this.thumbs.get(edge) as Raster;
      const image = sharp(t.rgba, {
        raw: { width: t.width, height: t.height, channels: 4 },
      }).removeAlpha();
      file = (
        this.codec === "webp"
          ? image.webp({ quality, effort: 6 })
          : this.codec === "avif"
            ? image.avif({ quality })
            : image.jpeg({ quality, mozjpeg: true })
      ).toBuffer();
      this.files.set(key, file);
    }
    return file;
  }

  private async largestFit(
    edge: number,
    budget: number,
  ): Promise<number | null> {
    if ((await this.encode(edge, 1)).length > budget) return null;
    let lo = 1;
    let hi = 101;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((await this.encode(edge, mid)).length <= budget) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  private judge(edge: number, quality: number): Promise<Candidate> {
    const key = `${edge}:${quality}`;
    let result = this.scored.get(key);
    if (!result) {
      result = this.encode(edge, quality).then(async (file) => {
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
        return { decoded, bytes: file.length, blurred };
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
  ): Promise<{ best: Scores | null; bySize: Record<string, number[]> }> {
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
    return {
      best: best && score(this.reference, best.decoded, best.bytes),
      bySize,
    };
  }
}

export async function scoreImage(
  image: string,
  reference: Raster,
): Promise<ImageScores> {
  const scores: ImageScores["scores"] = {};
  for (const arm of ARMS) {
    scores[arm.name] = chromahash(reference, arm.tier, arm.tune);
  }
  const longEdge = Math.max(reference.width, reference.height);
  const thumbs = new Map(
    CODEC_EDGES.filter((e) => e <= longEdge).map((e) => [
      e,
      shrink(reference, e),
    ]),
  );
  const fixedSize: ImageScores["fixedSize"] = {};
  for (const codec of CODECS) {
    const files = new CodecFiles(reference, codec, thumbs);
    for (const arm of ARMS) {
      if (arm.tune !== "") continue;
      const budget = scores[arm.name]?.bytes ?? 0;
      const contender = `${codec} <= ${arm.name}`;
      const { best, bySize } = await files.best(budget);
      scores[contender] = best;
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

async function tuningFiles(
  corpus: CorpusSet,
  splits: string[],
): Promise<ImageFile[]> {
  if (splits.some((s) => s !== "tune" && s !== "tune2")) {
    throw new Error("--split takes tune, tune2 or sealed4");
  }
  return (await fs.readdir(FIXTURES, { recursive: true }))
    .filter((f) => /\.(png|jpg|jpeg)$/.test(f) && !f.startsWith("sealed"))
    .map((f) => ({
      file: path.join(FIXTURES, f),
      name: path.basename(f).replace(/\.[^.]+$/, ""),
    }))
    .filter(
      ({ name }) =>
        inCorpus(name, corpus) &&
        splits.some((s) => inSplit(name, s as CorpusSplit)),
    );
}

/** The sealed images, once the experiment's record is past changing. */
async function sealedFiles(corpus: CorpusSet): Promise<ImageFile[]> {
  const status = execFileSync("pkl", ["eval", "-x", "status", RECORD], {
    encoding: "utf8",
  }).trim();
  if (status !== "frozen" && status !== "decided") {
    throw new Error(
      `sealed4 may be read only once ${RECORD} is frozen; it is ${status}`,
    );
  }
  return (await sealedImages())
    .filter((d) => d.content === corpus)
    .map((d) => ({ file: localFile(d), name: `${d.kind}/${d.title}` }));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      corpus: { type: "string", default: "photo" },
      split: { type: "string", default: "tune" },
      shard: { type: "string", default: "0/1" },
      out: { type: "string" },
      "max-images": { type: "string" },
    },
  });
  if (!values.out) throw new Error("--out is required");
  const corpus = values.corpus;
  if (corpus !== "photo" && corpus !== "graphic") {
    throw new Error(`--corpus ${corpus}: expected photo or graphic`);
  }
  const [shard = 0, shards = 1] = values.shard.split("/").map(Number);
  const listed =
    values.split === "sealed4"
      ? await sealedFiles(corpus)
      : await tuningFiles(corpus, values.split.split(","));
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
      await scoreImage(name, {
        rgba: new Uint8Array(flat),
        width: image.referenceWidth,
        height: image.referenceHeight,
      }),
    );
    console.error(`${name} ${((Date.now() - started) / 1000).toFixed(1)} s`);
    // Renamed into place, so a kill mid-write cannot leave half a file.
    writeFileSync(`${values.out}.part`, `${JSON.stringify(results)}\n`);
    renameSync(`${values.out}.part`, values.out);
  }
}

if (process.argv[1] === import.meta.filename) await main();
