/**
 * Is every placeholder acceptable? Looks for the faults that experiments/everyday
 * rejects outright, in each picture at each tier.
 *
 *   node dist/lqip/accept.js score tune|sealed OUT.json
 *   node dist/lqip/accept.js judge SCORES.json     exits 1 if anything fails
 */

import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { decodeViaRust, encodeViaRust } from "../adapters/chromahash.ts";
import { loadImage } from "../image-loader.ts";
import { type Defects, defects } from "./defects.ts";
import {
  EVERYDAY_LIST,
  type EverydayImage,
  everydayFile,
  fetchImages,
} from "./everyday.ts";
import type { Raster } from "./metrics.ts";

const TIERS = [0, 1, 2] as const;

/** Past any of these a picture fails. Frozen in experiments/everyday. */
export const LIMITS = { tint: 5, ripple: 3, overall: 5 } as const;
type Fault = keyof typeof LIMITS;

export interface PictureScores {
  image: string;
  content: "photo" | "graphic";
  kind: string;
  /** By tier code. */
  tiers: Record<string, Defects>;
}

/** The 512 px reference, over white like every format without alpha. */
async function opaque(file: string): Promise<Raster> {
  const image = await loadImage(file);
  const [width, height] = [image.referenceWidth, image.referenceHeight];
  const flat = await sharp(image.referenceRgba, {
    raw: { width, height, channels: 4 },
  })
    .flatten({ background: "#ffffff" })
    .ensureAlpha()
    .raw()
    .toBuffer();
  return { rgba: new Uint8Array(flat), width, height };
}

async function scorePicture(d: EverydayImage): Promise<PictureScores> {
  const original = await opaque(everydayFile(d));
  const { width, height, rgba } = original;
  const tiers = Object.fromEntries(
    TIERS.map((tier) => {
      const hash = encodeViaRust(width, height, rgba, "srgb", tier);
      const out = decodeViaRust(hash, "srgb");
      const decoded = { rgba: out.rgba, width: out.w, height: out.h };
      const rounded = Object.entries(defects(original, decoded)).map(
        ([name, v]) => [name, Math.round(v * 1000) / 1000],
      );
      return [tier, Object.fromEntries(rounded) as Defects];
    }),
  );
  return { image: d.title, content: d.content, kind: d.kind, tiers };
}

/** The limits a picture breaks at one tier. */
export function faults(d: Defects): Fault[] {
  return (Object.keys(LIMITS) as Fault[]).filter((f) => d[f] > LIMITS[f]);
}

/** Prints one line per tier and kind of content; true if nothing fails. */
export function judge(scores: readonly PictureScores[]): boolean {
  let clean = true;
  for (const tier of TIERS) {
    for (const content of ["photo", "graphic"] as const) {
      const rows = scores
        .filter((s) => s.content === content)
        .map((s) => ({ name: s.image, d: s.tiers[tier] as Defects }));
      const failed = rows.filter((r) => faults(r.d).length > 0);
      const worst = (f: Fault) => Math.max(...rows.map((r) => r.d[f]));
      const share = (test: (d: Defects) => boolean) =>
        `${rows.filter((r) => test(r.d)).length}`;
      console.log(
        `tier ${tier}, ${rows.length} ${content}s: ${failed.length} fail; worst tint ${worst("tint").toFixed(1)}, ripple ${worst("ripple").toFixed(1)}, overall ${worst("overall").toFixed(1)}; shapes lost in ${share((d) => d.shapes < 0.7)}, nearly blank ${share((d) => d.contrast < 0.3)}`,
      );
      for (const r of failed) {
        const list = faults(r.d).map((f) => `${f} ${r.d[f].toFixed(1)}`);
        console.log(`  ${r.name}: ${list.join(", ")}`);
      }
      clean &&= failed.length === 0;
    }
  }
  return clean;
}

async function main([step, what, out]: string[]): Promise<void> {
  if (step === "judge" && what) {
    const scores = JSON.parse(readFileSync(what, "utf8")) as PictureScores[];
    if (!judge(scores)) process.exitCode = 1;
  } else if (
    step === "score" &&
    (what === "tune" || what === "sealed") &&
    out
  ) {
    const all = JSON.parse(readFileSync(EVERYDAY_LIST, "utf8"));
    const images = (all as EverydayImage[]).filter((d) => d.split === what);
    await fetchImages(images);
    const scores: PictureScores[] = [];
    for (const d of images) scores.push(await scorePicture(d));
    writeFileSync(
      out,
      `[\n${scores.map((s) => JSON.stringify(s)).join(",\n")}\n]\n`,
    );
    judge(scores);
  } else {
    throw new Error("usage: accept.js score tune|sealed OUT | judge SCORES");
  }
}

if (process.argv[1] === import.meta.filename) await main(process.argv.slice(2));
