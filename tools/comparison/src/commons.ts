/** What Wikimedia Commons records about a file, and whether we may use it. */

import { politeFetch } from "./corpus-pin.ts";

export const COMMONS_API = "https://commons.wikimedia.org/w/api.php";

/** CC0, public domain, or CC BY / BY-SA at any version. Anything else is refused. */
function isFreeLicence(licence: string): boolean {
  const l = licence.trim();
  return (
    /^CC0( 1\.0)?$/i.test(l) ||
    /^Public domain$/i.test(l) ||
    /^CC BY(-SA)? (1\.0|2\.0|2\.5|3\.0|4\.0)( [a-z]{2,3})?$/i.test(l)
  );
}

/** What Commons records about one file, as far as this tool reads it. */
export interface CommonsFacts {
  title: string;
  url: string;
  descriptionUrl: string;
  sha1: string;
  mime: string;
  licence: string;
  author: string;
  make: string | null;
  model: string | null;
  /** EXIF Software, which names an editor a file passed through. */
  software: string | null;
  dateTimeOriginal: string | null;
  categories: string[];
  /** Stored dimensions and byte size, as Commons records them. */
  width: number;
  height: number;
  size: number;
}

interface ImageInfoPage {
  title: string;
  missing?: string;
  imageinfo?: {
    url: string;
    descriptionurl: string;
    sha1: string;
    mime: string;
    width?: number;
    height?: number;
    size?: number;
    extmetadata?: Record<string, { value: string }>;
    metadata?: { name: string; value: unknown }[] | null;
  }[];
}

const stripHtml = (s: string): string =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

export async function commonsFacts(
  titles: string[],
): Promise<Map<string, CommonsFacts | string>> {
  const out = new Map<string, CommonsFacts | string>();
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "1",
      prop: "imageinfo",
      iiprop: "url|sha1|mime|size|extmetadata|metadata",
      iiextmetadatafilter:
        "LicenseShortName|Artist|Categories|DateTimeOriginal",
      titles: batch.join("|"),
    });
    const answer = await politeFetch(`${COMMONS_API}?${params}`);
    const body = JSON.parse(answer.toString()) as {
      query?: {
        normalized?: { from: string; to: string }[];
        pages?: Record<string, ImageInfoPage>;
      };
    };
    const asked = new Map<string, string>(batch.map((t) => [t, t]));
    for (const { from, to } of body.query?.normalized ?? []) {
      asked.set(to, from);
    }
    for (const page of Object.values(body.query?.pages ?? {})) {
      const title = asked.get(page.title) ?? page.title;
      const info = page.imageinfo?.[0];
      if (page.missing !== undefined || info === undefined) {
        out.set(title, "Commons has no such file");
        continue;
      }
      const ext = info.extmetadata ?? {};
      const exif = new Map(
        (info.metadata ?? []).map((m) => [m.name, String(m.value)]),
      );
      out.set(title, {
        title: page.title,
        url: info.url,
        descriptionUrl: info.descriptionurl,
        sha1: info.sha1,
        mime: info.mime,
        licence: stripHtml(ext.LicenseShortName?.value ?? ""),
        author: stripHtml(ext.Artist?.value ?? ""),
        make: exif.get("Make")?.trim() || null,
        model: exif.get("Model")?.trim() || null,
        software: exif.get("Software")?.trim() || null,
        dateTimeOriginal: stripHtml(ext.DateTimeOriginal?.value ?? "") || null,
        categories: (ext.Categories?.value ?? "")
          .split("|")
          .map((c) => c.trim())
          .filter(Boolean),
        width: info.width ?? 0,
        height: info.height ?? 0,
        size: info.size ?? 0,
      });
    }
    for (const t of batch) {
      if (!out.has(t)) out.set(t, "Commons did not answer for it");
    }
  }
  return out;
}

/** The facts of a file we may use, or why we may not. */
export function admit(
  f: CommonsFacts | string | undefined,
): { facts: CommonsFacts } | { reason: string } {
  if (f === undefined) return { reason: "not asked" };
  if (typeof f === "string") return { reason: f };
  if (!isFreeLicence(f.licence)) {
    return { reason: `licence "${f.licence}" is not one the corpus admits` };
  }
  if (f.mime !== "image/jpeg" && f.mime !== "image/png") {
    return { reason: `${f.mime} is not JPEG or PNG` };
  }
  return { facts: f };
}

/** The title (`File:Name.jpg`) of the Commons page a pin gives as its source. */
export function pinnedTitle(source: string): string {
  const page = source.split("/wiki/")[1];
  if (page === undefined) throw new Error(`not a Commons page: ${source}`);
  return decodeURIComponent(page).replace(/_/g, " ");
}

/** A title or category naming a deleted, disputed or unfree file. */
export const UNFREE =
  /deletion|copyright violation|copyvio|possibly unfree|fair use|non-free|unfree/i;
/** A title or category naming machine-generated content. */
export const GENERATED =
  /\bAI[- ]generated|artificial intelligence|midjourney|stable diffusion|dall[-·]?e\b|generated by ai/i;
