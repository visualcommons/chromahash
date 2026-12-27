import { aspectFidelity } from "./aspect.ts";
import { isReal } from "./corpus.ts";
import { writeImageFile } from "./image-loader.ts";
import type { ImageEntry } from "./report-stats.ts";
import type {
  ComparisonImageJson,
  FormatJson,
  ImplementationJson,
} from "./types.ts";

/** Make a filesystem- and URL-safe slug for image file names. */
function slugify(value: string): string {
  return value.replace(/#/g, "sharp").replace(/[^A-Za-z0-9._-]+/g, "-");
}

/** Hex-encode a hash (empty input -> empty string). */
function toHex(bytes: Uint8Array): string {
  return bytes.length > 0 ? Buffer.from(bytes).toString("hex") : "";
}

/**
 * Write every preview as a file, point the entries at those files instead of
 * their inline data, and return the same pictures for the JSON report.
 */
export async function writeAssets(
  entries: ImageEntry[],
  imagesDir: string,
  imagesSubdir: string,
): Promise<ComparisonImageJson[]> {
  const jsonImages: ComparisonImageJson[] = [];
  for (const entry of entries) {
    const base = slugify(entry.name);

    const [originalFile, inputFile] = await Promise.all([
      writeImageFile(entry.originalDataUri, imagesDir, `${base}__original`),
      writeImageFile(entry.loResDataUri, imagesDir, `${base}__input`),
    ]);
    entry.originalDataUri = `${imagesSubdir}/${originalFile.fileName}`;
    entry.loResDataUri = `${imagesSubdir}/${inputFile.fileName}`;

    const formats: FormatJson[] = await Promise.all(
      entry.formatResults.map(async (r): Promise<FormatJson> => {
        let preview: string | null = null;
        let css: string | null = null;
        if (r.dataUri.startsWith("css:")) {
          // CSS-only formats (e.g. unpic) keep their sentinel; no file is written.
          css = r.dataUri.slice(4);
        } else if (r.dataUri) {
          const file = await writeImageFile(
            r.dataUri,
            imagesDir,
            `${base}__fmt-${slugify(r.formatName)}`,
          );
          preview = `${imagesSubdir}/${file.fileName}`;
          r.dataUri = preview;
        }
        return {
          formatName: r.formatName,
          encodedSizeBytes: r.encodedSizeBytes,
          decodedWidth: r.decodedWidth,
          decodedHeight: r.decodedHeight,
          preview,
          css,
          metrics: r.metrics,
          metricsBlurred: r.metricsBlurred,
          local: r.local,
          intrinsicSize: r.intrinsicSize,
          // Scored against the ORIGINAL: that is the shape which eventually
          // loads, so it is the shape the layout shift is felt against. The
          // harness's own <=100px encoder input contributes a little of this
          // (~0.5%), reported separately rather than netted out -- see
          // aspect.ts and `encoderInputFloor`.
          aspect: aspectFidelity(
            r.intrinsicSize,
            entry.originalWidth,
            entry.originalHeight,
          ),
        };
      }),
    );

    const implementations: ImplementationJson[] = await Promise.all(
      entry.harnessResults.map(async (r): Promise<ImplementationJson> => {
        let preview: string | null = null;
        if (r.dataUri) {
          const file = await writeImageFile(
            r.dataUri,
            imagesDir,
            `${base}__lang-${slugify(r.language)}`,
          );
          preview = `${imagesSubdir}/${file.fileName}`;
          r.dataUri = preview;
        }
        return {
          language: r.language,
          hash: toHex(r.hash),
          matches: r.matches,
          error: r.error,
          preview,
        };
      }),
    );

    jsonImages.push({
      name: entry.name,
      category: entry.category,
      real: isReal(entry.name),
      originalWidth: entry.originalWidth,
      originalHeight: entry.originalHeight,
      original: entry.originalDataUri,
      encoderInput: entry.loResDataUri,
      encoderInputWidth: entry.smallWidth,
      encoderInputHeight: entry.smallHeight,
      formats,
      implementations,
    });
  }
  return jsonImages;
}
