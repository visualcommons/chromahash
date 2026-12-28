/**
 * Draw the sealed corpus: 72 photographs and 72 graphics from Wikimedia Commons.
 *
 * Images are chosen by content only. No encoder runs here, and the order is a
 * hash of the seed and the title, so nobody's preference enters it. Photographs
 * are ranked by how much hard edge they hold and taken equally from each third.
 *
 *   node dist/lqip/draw.js facts OUT.json    ask Commons; downloads no image
 *   node dist/lqip/draw.js choose OUT.json   fetch, measure and record picks
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  COMMONS_API,
  type CommonsFacts,
  GENERATED,
  UNFREE,
  admit,
  commonsFacts,
  pinnedTitle,
} from "../commons.ts";
import { politeFetch } from "../corpus-pin.ts";
import { type PinSet, pins } from "../corpus.ts";
import { loadImage } from "../image-loader.ts";
import { hardEdgeShare } from "./hard-edges.ts";

const IMAGE_DIR = path.resolve(import.meta.dirname, "../../fixtures/sealed4");

/** Titles in splits that were sealed and later dropped. */
const RETIRED = path.resolve(
  import.meta.dirname,
  "../../fixtures/pins/retired.json",
);

const SEED = "large-tiers";
const PER_GRAPHIC_KIND = 12;
const PER_PHOTO_THIRD = 24;
/** Photographs measured per topic, so the thirds are cut from 120. */
const MEASURED_PER_TOPIC = 10;
/** One of the sizes Wikimedia asks clients to use; the reference is 512 px. */
const THUMB_WIDTH = 960;
/** Pages of 500 titles read from one category. */
const MAX_PAGES = 4;
/** Seconds between requests. */
const GAP = 3;

/**
 * Commons categories the photographs come from, ten from each. "churches"
 * replaced "streets" during the draw, before any encoder ran: that category
 * holds only nine images that pass with one per author.
 */
const PHOTO_TOPICS = [
  "people",
  "flowers",
  "fog",
  "beaches",
  "mountains",
  "food",
  "churches",
  "buildings",
  "signs",
  "automobiles",
  "ships",
  "snow",
];

/** Commons categories each kind of graphic comes from, in equal parts. */
const GRAPHIC_KINDS: Record<string, string[]> = {
  screenshot: [
    "Screenshots of free software",
    "Screenshots of websites",
    "Screenshots of web browsers",
  ],
  text: ["Information graphics", "Typography", "Alphabets"],
  chart: ["Line charts", "Bar charts", "Pie charts"],
  map: ["OpenStreetMap maps", "Topographic maps", "Road maps"],
  "line art": [
    "Line drawings",
    "Electronic circuit diagrams",
    "Coloring pages",
  ],
  "logo or comic": ["PNG logos", "Comic strips", "Comics"],
};

/**
 * Files filed under a graphic category that do not belong there, found by
 * looking at the drawn pictures before any encoder ran. The next file in the
 * seeded order takes each one's place.
 */
const NOT_GRAPHICS: Record<string, string> = {
  "File:Ilustracja spadowa.jpg": "a photograph of a beach",
  "File:Voyage d'aventure.jpg": "a photograph of a map held in a car",
  "File:PVeff(rev170324).png": "a later revision of a chart already drawn",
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
  /** SHA-256 of the 960 px version that is scored. */
  sha256?: string;
  /** Photographs: hard-edge share of the 512 px reference. */
  hardEdge?: number;
  third?: "smooth" | "medium" | "sharp";
}

const order = (title: string, seed: string) =>
  createHash("sha256").update(`${seed}:${title}`).digest("hex");
export const sleep = (seconds: number) =>
  new Promise((resolve) => setTimeout(resolve, seconds * 1000));

function sealed4Refusal(
  content: DrawnImage["content"],
  f: CommonsFacts,
): string | null {
  const words = [f.title, ...f.categories].join(" | ");
  if (f.author === "") return "no author recorded";
  if (UNFREE.test(words)) return "deletion or unfree category";
  if (GENERATED.test(words)) return "machine-generated";
  if (f.width <= THUMB_WIDTH) return "too small";
  if (Math.max(f.width, f.height) > 8 * Math.min(f.width, f.height)) {
    return "a strip narrower than 1:8";
  }
  if (content === "graphic" && f.model !== null) return "a photograph";
  const misfiled = NOT_GRAPHICS[f.title];
  if (content === "graphic" && misfiled !== undefined) return misfiled;
  if (content === "photo" && f.mime !== "image/jpeg") return "not a photograph";
  return null;
}

/** Ask the Commons API, waiting exactly as long as it asks when throttled. */
async function api(params: Record<string, string>): Promise<unknown> {
  const query = new URLSearchParams({
    action: "query",
    format: "json",
    ...params,
  });
  const body = JSON.parse(
    (await politeFetch(`${COMMONS_API}?${query}`)).toString(),
  ) as {
    error?: { info: string };
  };
  if (body.error) throw new Error(`Commons: ${body.error.info}`);
  await sleep(GAP);
  return body;
}

/** The files directly in a category, up to {@link MAX_PAGES} pages. */
async function categoryFiles(category: string): Promise<string[]> {
  const titles: string[] = [];
  let from: Record<string, string> = {};
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = (await api({
      list: "categorymembers",
      cmtitle: `Category:${category}`,
      cmtype: "file",
      cmlimit: "500",
      ...from,
    })) as {
      continue?: { cmcontinue: string };
      query: { categorymembers: { title: string }[] };
    };
    titles.push(...body.query.categorymembers.map((m) => m.title));
    if (!body.continue) break;
    from = { cmcontinue: body.continue.cmcontinue };
  }
  return titles;
}

/** What one kind of picture is drawn from, and what it may not contain. */
export interface Pool {
  content: DrawnImage["content"];
  kind: string;
  categories: readonly string[];
  want: number;
  seed: string;
  refusal: (f: CommonsFacts) => string | null;
}

/** Admitted images of one kind, taken from its categories in turn. */
export async function pool(
  { content, kind, categories, want, seed, refusal }: Pool,
  seen: { titles: Set<string>; authors: Set<string> },
): Promise<DrawnImage[]> {
  const lists: string[][] = [];
  for (const category of categories) {
    const titles = await categoryFiles(category);
    lists.push(
      titles.sort((a, b) => (order(a, seed) < order(b, seed) ? -1 : 1)),
    );
  }
  const taken: DrawnImage[] = [];
  const quota = Math.ceil(want / categories.length);
  for (const titles of lists) {
    let left = Math.min(quota, want - taken.length);
    for (let i = 0; i < titles.length && left > 0; i += 20) {
      const batch = titles.slice(i, i + 20);
      const facts = await commonsFacts(batch);
      await sleep(GAP);
      for (const title of batch) {
        if (left === 0) break;
        const admitted = admit(facts.get(title));
        if ("reason" in admitted) continue;
        const f = admitted.facts;
        if (refusal(f) !== null) continue;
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

/** Commons titles of every picture an earlier corpus pinned. */
export function usedBefore(): string[] {
  const sets: PinSet[] = ["photo", "graphic", "alpha"];
  const now = sets.flatMap((s) => pins(s)).map((p) => pinnedTitle(p.source));
  return [...now, ...(JSON.parse(readFileSync(RETIRED, "utf8")) as string[])];
}

/** Asks for every pool, saving after each so an interrupted run can resume. */
async function facts(out: string): Promise<void> {
  // Nothing used before may be drawn again.
  const pinned = usedBefore();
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
  const kinds = [
    ...Object.entries(GRAPHIC_KINDS).map(([kind, categories]) => ({
      content: "graphic" as const,
      kind,
      categories,
      want: PER_GRAPHIC_KIND,
    })),
    ...PHOTO_TOPICS.map((topic) => ({
      content: "photo" as const,
      kind: topic,
      categories: [`Quality images of ${topic}`],
      want: MEASURED_PER_TOPIC,
    })),
  ];
  for (const { content, kind, categories, want } of kinds) {
    if (drawn.some((d) => d.kind === kind)) continue;
    const refusal = (f: CommonsFacts) => sealed4Refusal(content, f);
    const from = { content, kind, categories, want, seed: SEED, refusal };
    drawn.push(...(await pool(from, seen)));
    save();
    console.log(`${kind}: ${drawn.length} so far`);
  }
}

/** Where Wikimedia serves a file scaled to `width`, one of its fixed sizes. */
export function thumbnailUrl(url: string, width = THUMB_WIDTH): string {
  const name = path.posix.basename(url);
  const base = url.replace("/commons/", "/commons/thumb/");
  return `${base}/${width}px-${name}`;
}

/** The committed list of sealed images. */
export const SEALED_LIST = path.resolve(
  import.meta.dirname,
  "../../fixtures/pins/sealed4.json",
);

/** Fetch any sealed image that is missing, and check every one. */
export async function sealedImages(): Promise<DrawnImage[]> {
  const images = JSON.parse(readFileSync(SEALED_LIST, "utf8")) as DrawnImage[];
  mkdirSync(IMAGE_DIR, { recursive: true });
  for (const d of images) {
    const local = localFile(d);
    if (!existsSync(local)) {
      writeFileSync(local, await politeFetch(thumbnailUrl(d.url)));
      await sleep(GAP);
    }
    const got = createHash("sha256").update(readFileSync(local)).digest("hex");
    if (got !== d.sha256) {
      throw new Error(`${local}: SHA-256 ${got}, expected ${d.sha256}`);
    }
  }
  return images;
}

/** The local copy of a drawn image, named by the original's SHA-1. */
export function localFile(d: DrawnImage): string {
  return path.join(IMAGE_DIR, `${d.sha1}${path.extname(d.url).toLowerCase()}`);
}

async function choose(file: string): Promise<void> {
  const drawn = JSON.parse(readFileSync(file, "utf8")) as DrawnImage[];
  mkdirSync(IMAGE_DIR, { recursive: true });
  for (const d of drawn) {
    const local = localFile(d);
    if (!existsSync(local)) {
      writeFileSync(local, await politeFetch(thumbnailUrl(d.url)));
      await sleep(GAP);
    }
    d.sha256 = createHash("sha256").update(readFileSync(local)).digest("hex");
    if (d.content !== "photo") continue;
    const image = await loadImage(local);
    d.hardEdge = hardEdgeShare({
      rgba: image.referenceRgba,
      width: image.referenceWidth,
      height: image.referenceHeight,
    });
  }
  const photos = drawn.filter((d) => d.content === "photo");
  const ranked = [...photos].sort(
    (a, b) => (a.hardEdge ?? 0) - (b.hardEdge ?? 0),
  );
  const size = ranked.length / 3;
  const picks = (["smooth", "medium", "sharp"] as const).flatMap((third, i) =>
    ranked
      .slice(Math.round(i * size), Math.round((i + 1) * size))
      .sort((a, b) => (order(a.title, SEED) < order(b.title, SEED) ? -1 : 1))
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
