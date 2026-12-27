/**
 * Draw the sealed corpus: 72 photographs and 72 graphics from Wikimedia Commons.
 *
 * Images are chosen by content only. No encoder runs here, and the order is a
 * hash of the seed and the title, so nobody's preference enters it. Photographs
 * are ranked by how much hard edge they hold and taken equally from each third.
 *
 *   node dist/lqip/draw.js facts OUT.json    ask Commons; downloads no image
 *   node dist/lqip/draw.js choose OUT.json   measure thumbnails, record picks
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ALPHA_IMAGES } from "../alpha-images.ts";
import {
  type CommonsFacts,
  GENERATED,
  UNFREE,
  admit,
  commonsFacts,
  commonsSearch,
  pinnedCommonsTitle,
} from "../corpus-covariates.ts";
import { USER_AGENT } from "../corpus-pin.ts";
import { GRAPHIC_IMAGES } from "../graphic-images.ts";
import { upright } from "../image-loader.ts";
import { CURATED_IMAGES } from "../natural-images.ts";
import { hardEdgeShare } from "./hard-edges.ts";

const SEED = "large-tiers";
const PER_GRAPHIC_KIND = 12;
const PER_PHOTO_THIRD = 24;
/** Photographs measured per topic, so the thirds are cut from 120. */
const MEASURED_PER_TOPIC = 10;
const THUMB_WIDTH = 500;
/** Seconds between image requests. */
const GAP = 4;

/** Small enough to fetch politely, large enough to fill the 512 px reference. */
const LIMITS = "filesize:<8000 filew:>1000";

const photo = (topic: string) =>
  `incategory:"Quality images" filemime:image/jpeg ${LIMITS} ${topic}`;
const graphic = (terms: string) => `filemime:image/png ${LIMITS} ${terms}`;

const PHOTO_TOPICS: Record<string, string[]> = {
  portrait: [photo("portrait")],
  animal: [photo("bird OR mammal")],
  flower: [photo("flower macro")],
  fog: [photo("fog OR mist")],
  beach: [photo("beach OR sea")],
  mountain: [photo("mountain")],
  food: [photo("food")],
  street: [photo("street")],
  facade: [photo("facade")],
  sign: [photo("sign OR lettering")],
  vehicle: [photo("train OR car")],
  interior: [photo("interior")],
};

const GRAPHIC_KINDS: Record<string, string[]> = {
  screenshot: [
    graphic('screenshot "free software"'),
    graphic("screenshot website"),
    graphic('screenshot "user interface"'),
  ],
  text: [
    graphic('"font sample"'),
    graphic('"typeface specimen"'),
    graphic("infographic"),
  ],
  chart: [
    graphic('"bar chart"'),
    graphic('"line graph"'),
    graphic('"pie chart"'),
  ],
  map: [
    graphic('"location map"'),
    graphic('"topographic map"'),
    graphic('"election results" map'),
  ],
  "line art": [
    graphic('"line art"'),
    graphic('"line drawing"'),
    graphic('"circuit diagram"'),
  ],
  "logo or comic": [
    graphic("logo"),
    graphic('"comic strip"'),
    graphic("webcomic"),
  ],
};

/** An admitted image, and later a chosen one. */
export interface DrawnImage {
  content: "photo" | "graphic";
  kind: string;
  title: string;
  url: string;
  source: string;
  sha1: string;
  author: string;
  licence: string;
  width: number;
  height: number;
  /** Photographs: hard-edge share of the 500 px thumbnail. */
  hardEdge?: number;
  third?: "smooth" | "medium" | "sharp";
}

const order = (title: string) =>
  createHash("sha256").update(`${SEED}:${title}`).digest("hex");
const sleep = (seconds: number) =>
  new Promise((resolve) => setTimeout(resolve, seconds * 1000));

function refusal(
  content: DrawnImage["content"],
  f: CommonsFacts,
): string | null {
  const words = [f.title, ...f.categories].join(" | ");
  if (f.author === "") return "no author recorded";
  if (UNFREE.test(words)) return "deletion or unfree category";
  if (GENERATED.test(words)) return "machine-generated";
  if (Math.max(f.width, f.height) < 1000) return "too small";
  if (Math.max(f.width, f.height) > 8 * Math.min(f.width, f.height)) {
    return "a strip narrower than 1:8";
  }
  if (content === "graphic" && f.model !== null) return "a photograph";
  return null;
}

/** Admitted images of one kind, taken from its queries in turn. */
async function pool(
  content: DrawnImage["content"],
  kind: string,
  queries: readonly string[],
  want: number,
  seen: { titles: Set<string>; authors: Set<string> },
): Promise<DrawnImage[]> {
  const lists: string[][] = [];
  for (const query of queries) {
    const { titles } = await commonsSearch(query);
    lists.push(titles.sort((a, b) => (order(a) < order(b) ? -1 : 1)));
    await sleep(1);
  }
  const taken: DrawnImage[] = [];
  const quota = Math.ceil(want / queries.length);
  for (const titles of lists) {
    let left = Math.min(quota, want - taken.length);
    for (let i = 0; i < titles.length && left > 0; i += 20) {
      const batch = titles.slice(i, i + 20);
      const facts = await commonsFacts(batch);
      await sleep(1);
      for (const title of batch) {
        if (left === 0) break;
        const admitted = admit(facts.get(title));
        if ("reason" in admitted) continue;
        const f = admitted.facts;
        if (refusal(content, f) !== null) continue;
        if (seen.titles.has(f.title) || seen.authors.has(f.author)) continue;
        seen.titles.add(f.title);
        seen.authors.add(f.author);
        taken.push({
          content,
          kind,
          title: f.title,
          url: f.url.replace(/\?.*$/, ""),
          source: f.descriptionUrl,
          sha1: f.sha1,
          author: f.author,
          licence: f.licence,
          width: f.width,
          height: f.height,
        });
        left--;
      }
    }
  }
  if (taken.length < want) {
    throw new Error(`${kind}: only ${taken.length} of ${want} images admitted`);
  }
  return taken;
}

/** Asks for every pool, saving after each so an interrupted run can resume. */
async function facts(out: string): Promise<void> {
  // Nothing already pinned, sealed or not, may be drawn again.
  const pinned = [...CURATED_IMAGES, ...ALPHA_IMAGES, ...GRAPHIC_IMAGES].map(
    (p) => pinnedCommonsTitle(p.source) ?? "",
  );
  const seen = {
    titles: new Set(pinned),
    authors: new Set<string>(),
  };
  const drawn: DrawnImage[] = existsSync(out)
    ? (JSON.parse(readFileSync(out, "utf8")) as DrawnImage[])
    : [];
  for (const d of drawn) {
    seen.titles.add(d.title);
    seen.authors.add(d.author);
  }
  const save = () => writeFileSync(out, `${JSON.stringify(drawn, null, 2)}\n`);
  for (const [kind, queries] of Object.entries(GRAPHIC_KINDS)) {
    if (drawn.some((d) => d.kind === kind)) continue;
    drawn.push(
      ...(await pool("graphic", kind, queries, PER_GRAPHIC_KIND, seen)),
    );
    save();
    console.log(`${kind}: ${drawn.length} so far`);
  }
  for (const [topic, queries] of Object.entries(PHOTO_TOPICS)) {
    if (drawn.some((d) => d.kind === topic)) continue;
    drawn.push(
      ...(await pool("photo", topic, queries, MEASURED_PER_TOPIC, seen)),
    );
    save();
    console.log(`${topic}: ${drawn.length} so far`);
  }
}

function thumbnailUrl(url: string): string {
  const name = path.posix.basename(url);
  const base = url.replace("/commons/", "/commons/thumb/");
  return `${base}/${THUMB_WIDTH}px-${name}`;
}

/** Fetch one image, waiting exactly as long as the host asks. */
export async function politeFetch(url: string): Promise<Buffer> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
    });
    const body = Buffer.from(await response.arrayBuffer());
    if (response.ok) return body;
    if (response.status !== 429 && response.status < 500) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    const wait = Number(response.headers.get("retry-after")) || 60;
    console.log(`HTTP ${response.status}: waiting ${wait} s as asked`);
    await sleep(wait + 5);
  }
  throw new Error(`still refused after waiting: ${url}`);
}

async function choose(file: string): Promise<void> {
  const drawn = JSON.parse(readFileSync(file, "utf8")) as DrawnImage[];
  const photos = drawn.filter((d) => d.content === "photo");
  for (const p of photos) {
    if (p.hardEdge !== undefined) continue;
    const { data, info } = await upright(await politeFetch(thumbnailUrl(p.url)))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    p.hardEdge = hardEdgeShare({
      rgba: new Uint8Array(data),
      width: info.width,
      height: info.height,
    });
    writeFileSync(file, `${JSON.stringify(drawn, null, 2)}\n`);
    await sleep(GAP);
  }
  const ranked = [...photos].sort(
    (a, b) => (a.hardEdge ?? 0) - (b.hardEdge ?? 0),
  );
  const size = ranked.length / 3;
  const picks = (["smooth", "medium", "sharp"] as const).flatMap((third, i) =>
    ranked
      .slice(Math.round(i * size), Math.round((i + 1) * size))
      .sort((a, b) => (order(a.title) < order(b.title) ? -1 : 1))
      .slice(0, PER_PHOTO_THIRD)
      .map((p) => ({ ...p, third })),
  );
  const chosen = [...drawn.filter((d) => d.content === "graphic"), ...picks];
  const out = file.replace(/\.json$/, ".chosen.json");
  writeFileSync(out, `${JSON.stringify(chosen, null, 2)}\n`);
  console.log(`${chosen.length} images chosen`);
}

if (process.argv[1] === import.meta.filename) {
  const [, , step, file] = process.argv;
  if (step === "facts" && file) await facts(file);
  else if (step === "choose" && file) await choose(file);
  else throw new Error("usage: draw.js facts|choose FILE");
}
