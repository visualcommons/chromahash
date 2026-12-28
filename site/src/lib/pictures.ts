/** The generated pictures, and what each format is called on the page. */

import generated from "../generated/pictures.json" with { type: "json" };

export const FORMATS = {
  t0: { name: "ChromaHash", unit: "bytes" },
  t1: { name: "ChromaHash", unit: "bytes" },
  t2: { name: "ChromaHash", unit: "bytes" },
  thumbhash: { name: "ThumbHash", unit: "bytes" },
  // A BlurHash is text, one byte per character.
  blurhash: { name: "BlurHash", unit: "characters" },
  webp: { name: "WebP", unit: "bytes" },
} as const;

export type Format = keyof typeof FORMATS;

export interface Placeholder {
  bytes: number;
  width: number;
  height: number;
}

export interface Picture {
  id: string;
  kind: string;
  title: string;
  author: string;
  licence: string;
  source: string;
  width: number;
  height: number;
  placeholders: Partial<Record<Format, Placeholder>>;
}

export const drawn: number = generated.drawn;
export const pictures = generated.pictures as Picture[];

const byId = new Map(pictures.map((p) => [p.id, p]));

export function picture(id: string): Picture {
  const found = byId.get(id);
  if (!found) throw new Error(`no picture ${id}: see src/data/homepage.json`);
  return found;
}

export function placeholder(p: Picture, format: Format): Placeholder {
  const found = p.placeholders[format];
  if (!found) throw new Error(`${p.id} has no ${format} placeholder`);
  return found;
}

export const fullUrl = (p: Picture) => `/pictures/${p.id}.webp`;
export const placeholderUrl = (p: Picture, format: Format) =>
  `/pictures/${p.id}-${format}.png`;
