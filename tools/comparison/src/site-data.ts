/**
 * Make the pictures the website shows: every everyday picture that `site/`
 * does not exclude, with its placeholder in each format.
 *
 *   node dist/site-data.js
 *
 * Writes site/public/pictures/ and site/src/generated/pictures.json. Downloads
 * what is missing, and says which pictures are not byte for byte the ones scored.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { upright } from "./image-loader.ts";
import { opaque } from "./lqip/accept.ts";
import {
  type EverydayImage,
  everydayFile,
  everydayImages,
} from "./lqip/everyday.ts";
import type { Raster } from "./lqip/metrics.ts";
import { blurHash, chromaHash, thumbHash } from "./lqip/rivals.ts";
import { CodecFiles, thumbnails } from "./lqip/score.ts";
import { isShard, sharded } from "./shards.ts";

const SITE = path.resolve(import.meta.dirname, "../../../site");
const PICTURES = path.join(SITE, "public/pictures");
/** Long edge of the pictures shown: twice the size of the largest tile. */
const SHOWN_EDGE = 720;
/** Tier 2's size, which the WebP files may not exceed. */
const WEBP_BUDGET = 108;

interface SitePlaceholder {
  bytes: number;
  /** Size of the decode, and so the shape the format reserves. */
  width: number;
  height: number;
}

interface SitePicture {
  id: string;
  kind: string;
  title: string;
  author: string;
  licence: string;
  source: string;
  width: number;
  height: number;
  placeholders: Record<string, SitePlaceholder>;
}

const excluded = new Set(
  (
    JSON.parse(
      readFileSync(path.join(SITE, "src/data/excluded.json"), "utf8"),
    ) as { id: string }[]
  ).map((e) => e.id),
);

const idOf = (d: EverydayImage) => d.sha1.slice(0, 10);

async function writePng(r: Raster, file: string): Promise<void> {
  await sharp(r.rgba, {
    raw: { width: r.width, height: r.height, channels: 4 },
  })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(file);
}

async function make(d: EverydayImage): Promise<SitePicture> {
  const id = idOf(d);
  const original = await opaque(everydayFile(d));
  const files = new CodecFiles(original, "webp", thumbnails(original));
  const { best } = await files.best(WEBP_BUDGET);
  const made: Record<string, { bytes: number; decoded: Raster }> = {
    t0: chromaHash(original, 0),
    t1: chromaHash(original, 1),
    t2: chromaHash(original, 2),
    thumbhash: await thumbHash(original),
    blurhash: await blurHash(original),
    ...(best && { webp: best }),
  };
  const placeholders: SitePicture["placeholders"] = {};
  for (const [format, { bytes, decoded }] of Object.entries(made)) {
    await writePng(decoded, path.join(PICTURES, `${id}-${format}.png`));
    const { width, height } = decoded;
    placeholders[format] = { bytes, width, height };
  }
  await upright(readFileSync(everydayFile(d)))
    .resize(SHOWN_EDGE, SHOWN_EDGE, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .webp({ quality: 80 })
    .toFile(path.join(PICTURES, `${id}.webp`));
  return {
    id,
    kind: d.kind,
    title: d.title.replace(/^File:/, "").replace(/\.\w+$/, ""),
    author: d.author,
    licence: d.licence,
    source: d.source,
    width: original.width,
    height: original.height,
    placeholders,
  };
}

const drawn = [
  ...(await everydayImages("tune", { anyResize: true })),
  ...(await everydayImages("sealed", { anyResize: true })),
];
const unknown = [...excluded].filter(
  (id) => !drawn.some((d) => idOf(d) === id),
);
if (unknown.length > 0) {
  throw new Error(
    `excluded.json names no known picture: ${unknown.join(", ")}`,
  );
}
if (!isShard) {
  rmSync(PICTURES, { recursive: true, force: true });
  mkdirSync(PICTURES, { recursive: true });
  mkdirSync(path.join(SITE, "src/generated"), { recursive: true });
}
const shown = drawn.filter((d) => !excluded.has(idOf(d)));
const pictures = await sharded(shown, make);
writeFileSync(
  path.join(SITE, "src/generated/pictures.json"),
  `${JSON.stringify({ drawn: drawn.length, pictures })}\n`,
);
console.log(`${pictures.length} of ${drawn.length} pictures written`);
