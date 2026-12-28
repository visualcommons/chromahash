/**
 * The pinned pictures: `fixtures/pins/<set>.json` says where each comes from,
 * who made it, its licence and the SHA-256 of its exact bytes.
 *
 * The pictures themselves are downloaded, never committed. Every use checks
 * the digest, because a changed or missing file would move every mean.
 */

import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { ensurePinnedFixture } from "./corpus-pin.ts";

const FIXTURES = path.resolve(import.meta.dirname, "../fixtures");

/** One pinned picture. */
export interface Pin {
  /** File name without extension. Its prefix sets the report's category. */
  label: string;
  url: string;
  /** Both are tuning data; `tune2` was once held out. */
  split: "tune" | "tune2";
  sha256: string;
  source: string;
  author: string;
  licence: string;
  /** What the picture is here to cover. */
  covers?: string;
}

/** Where each set of pictures is kept, under `fixtures/`. */
const DIRECTORIES = {
  photo: "natural",
  kodak: "holdout",
  graphic: "graphic",
  alpha: "alpha",
} as const;

export type PinSet = keyof typeof DIRECTORIES;

/** Start of each real picture's file name. Any other picture is generated. */
const REAL_PREFIXES = [
  "natural-",
  "portrait-",
  "night-",
  "chroma-",
  "kodak",
  "cutout-",
  "graphic-",
];

export function pins(set: PinSet): Pin[] {
  const file = path.join(FIXTURES, "pins", `${set}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as Pin[];
}

/** Where a pinned picture is kept once downloaded. */
export function pinPath(set: PinSet, pin: Pin): string {
  const ext = path.extname(pin.url).toLowerCase();
  return path.join(FIXTURES, DIRECTORIES[set], `${pin.label}${ext}`);
}

/**
 * Download what is missing from a set, check every file and return the paths.
 * `only` limits it to the pictures with those labels.
 */
export async function ensurePins(
  set: PinSet,
  only?: readonly string[],
): Promise<string[]> {
  const all = pins(set);
  const wanted = all.filter((p) => only?.includes(p.label) ?? true);
  if (only && wanted.length !== only.length) {
    const known = new Set(all.map((p) => p.label));
    const unknown = only.filter((label) => !known.has(label));
    throw new Error(`no such picture in ${set}: ${unknown.join(", ")}`);
  }
  await fs.mkdir(path.join(FIXTURES, DIRECTORIES[set]), { recursive: true });
  const paths: string[] = [];
  for (const pin of wanted) {
    const filePath = pinPath(set, pin);
    await ensurePinnedFixture({
      filePath,
      url: pin.url,
      sha256: pin.sha256,
      label: pin.label,
    });
    paths.push(filePath);
  }
  return paths;
}

/** Whether a picture is real content, rather than a generated test pattern. */
export function isReal(name: string): boolean {
  return REAL_PREFIXES.some((prefix) => name.startsWith(prefix));
}
