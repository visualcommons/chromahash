/**
 * Draw the everyday-gallery corpus: what ordinary photo libraries hold, rather
 * than photographs picked for their quality. Twenty kinds, sixteen of each,
 * dealt alternately into a tuning half and a sealed half.
 *
 * As in draw.ts, no encoder runs here and a hash of the title sets the order.
 *
 *   node dist/lqip/everyday.js draw OUT.json    ask Commons; resumable
 *   node dist/lqip/everyday.js fetch LIST.json  download and record SHA-256
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type CommonsFacts, GENERATED, UNFREE } from "../commons.ts";
import { politeFetch } from "../corpus-pin.ts";
import {
  type DrawnImage,
  type Pool,
  SEALED_LIST,
  pool,
  sleep,
  thumbnailUrl,
  usedBefore,
} from "./draw.ts";

const SEED = "everyday-gallery";
const PER_KIND = 16;
const IMAGE_DIR = path.resolve(import.meta.dirname, "../../fixtures/everyday");

/** The committed list. */
export const EVERYDAY_LIST = path.resolve(
  import.meta.dirname,
  "../../fixtures/pins/everyday.json",
);

/** Commons categories per kind. Phone models stand in for "taken casually". */
const KINDS: Record<
  DrawnImage["content"],
  Record<string, readonly string[]>
> = {
  photo: {
    "iPhone snapshot": [
      "Taken with iPhone X",
      "Taken with iPhone 13",
      "Taken with iPhone 7",
      "Taken with iPhone 11",
    ],
    "Android snapshot": [
      "Taken with Samsung Galaxy S7",
      "Taken with Samsung Galaxy A50",
      "Taken with Xiaomi Redmi Note 10",
      "Taken with Google Pixel 6",
    ],
    selfie: ["Selfies", "Group selfies"],
    pet: ["Sleeping cats", "Cats", "Dogs", "Domestic cats"],
    food: ["Meals", "Dinners", "Street food", "Birthday cakes"],
    "at home": ["Living rooms", "Kitchens", "Bedrooms", "Desks"],
    "low light": ["Concerts", "Karaoke", "Fireworks", "Light painting"],
    blurred: ["Motion blur", "Shallow focus"],
    gathering: ["Parties", "Weddings", "Wikimedia meetups"],
    plants: ["Houseplants", "Gardens"],
    belongings: ["Shoes", "Toys", "Knitting", "Coffee cups"],
    outdoors: ["Beaches", "Hiking", "Sunsets", "Sky"],
    street: ["Buses", "Shops", "Bicycles"],
    "glass and mirrors": [
      "Raindrops on windows",
      "Views from windows",
      "Reflections in mirrors",
    ],
  },
  graphic: {
    "paper slip": ["Tickets", "Shop receipts", "Business cards"],
    "notes and boards": ["Whiteboards", "Blackboards", "Cursive"],
    "phone screenshot": [
      "Wikipedia iOS app screenshots",
      "Screenshots of mobile application",
      "IOS screenshots",
    ],
    "computer screenshot": [
      "Screenshots for tutorials",
      "Online meetings screenshots",
      "Screenshots of Linux software",
    ],
    meme: [
      "Unidentified internet memes",
      "Impact (typeface)",
      "Internet memes about Wikipedia",
    ],
    "poster or cover": ["Posters", "Book covers"],
  },
};

/** Commons awards given for technical or aesthetic quality. */
const AWARDED = /\b(quality|featured|valued) (images?|pictures?)\b/i;
/** Pictures nobody reviewing the corpus should have to meet. */
const UNSUITABLE =
  /\b(nud(e|es|ity)|naked|topless|erotic\w*|sex\w*|porn\w*|genital\w*|penis\w*|vulva\w*|breasts?|lingerie|underwear|child(ren)?|kids?|bab(y|ies)|toddlers?|infants?|boys?|girls?|corpses?|gore)\b/i;

function refusal(f: CommonsFacts): string | null {
  const words = [f.title, ...f.categories].join(" | ");
  if (f.author === "") return "no author recorded";
  if (UNFREE.test(words)) return "deletion or unfree category";
  if (GENERATED.test(words)) return "machine-generated";
  if (AWARDED.test(words)) return "picked for its quality";
  if (UNSUITABLE.test(words)) return "unsuitable";
  if (f.width <= 500) return "too small";
  if (Math.max(f.width, f.height) > 8 * Math.min(f.width, f.height)) {
    return "a strip narrower than 1:8";
  }
  return null;
}

export interface EverydayImage extends DrawnImage {
  split: "tune" | "sealed";
}

const read = (file: string) =>
  JSON.parse(readFileSync(file, "utf8")) as EverydayImage[];
const save = (file: string, images: EverydayImage[]) =>
  writeFileSync(file, `${JSON.stringify(images, null, 2)}\n`);

async function draw(out: string): Promise<void> {
  const drawn = existsSync(out) ? read(out) : [];
  const sealed = JSON.parse(readFileSync(SEALED_LIST, "utf8")) as DrawnImage[];
  const used = [...usedBefore(), ...sealed.map((d) => d.title)];
  const titles = new Set([...used, ...drawn.map((d) => d.title)]);
  const pools: Pool[] = (["photo", "graphic"] as const).flatMap((content) =>
    Object.entries(KINDS[content]).map(([kind, categories]) => ({
      content,
      kind,
      categories,
      want: PER_KIND,
      seed: SEED,
      refusal,
    })),
  );
  for (const p of pools) {
    if (drawn.some((d) => d.kind === p.kind)) continue;
    // One picture per author within a kind.
    const images = await pool(p, { titles, authors: new Set() });
    drawn.push(
      ...images.map((d, i) => ({
        ...d,
        split: i % 2 === 0 ? ("tune" as const) : ("sealed" as const),
      })),
    );
    save(out, drawn);
    console.log(`${p.kind}: ${drawn.length} so far`);
  }
}

/** The local copy of an image, named by the original's SHA-1. */
export function everydayFile(d: DrawnImage): string {
  return path.join(IMAGE_DIR, `${d.sha1}${path.extname(d.url).toLowerCase()}`);
}

/**
 * Download what is missing. A recorded SHA-256 is checked, a missing one set.
 *
 * Wikimedia's data centres can hold resizes of one original made at different
 * times, whose bytes differ. Scores need the recorded one. `anyResize` accepts
 * the others, with a warning, for showing pictures.
 */
export async function fetchImages(
  images: EverydayImage[],
  { anyResize = false } = {},
): Promise<void> {
  mkdirSync(IMAGE_DIR, { recursive: true });
  for (const d of images) {
    const local = everydayFile(d);
    if (!existsSync(local)) {
      const url = thumbnailUrl(d.url, d.width > 960 ? 960 : 500);
      writeFileSync(local, await politeFetch(url));
      await sleep(2);
    }
    const got = createHash("sha256").update(readFileSync(local)).digest("hex");
    if (d.sha256 !== undefined && d.sha256 !== got) {
      if (anyResize) {
        console.warn(`${d.title}: not the resize that was scored`);
        continue;
      }
      throw new Error(`${local}: SHA-256 ${got}, expected ${d.sha256}`);
    }
    d.sha256 = got;
  }
}

/** One half of the committed list, downloaded and checked. */
export async function everydayImages(
  split: EverydayImage["split"],
  options?: { anyResize?: boolean },
): Promise<EverydayImage[]> {
  const images = read(EVERYDAY_LIST).filter((d) => d.split === split);
  await fetchImages(images, options);
  return images;
}

if (process.argv[1] === import.meta.filename) {
  const [, , step, file] = process.argv;
  if (step === "draw" && file) {
    await draw(file);
  } else if (step === "fetch" && file) {
    const images = read(file);
    await fetchImages(images);
    save(file, images);
    console.log(`${images.length} images present`);
  } else {
    throw new Error("usage: everyday.js draw|fetch FILE");
  }
}
