/** Averages per format, and which category a picture belongs to. */

import { aspectFidelity, log2ToPct } from "./aspect.ts";
import { bootstrapCI, quantile } from "./stats.ts";
import type {
  FormatResult,
  FormatStat,
  HarnessResult,
  ImageCategory,
  LocalMetrics,
  MetricResult,
} from "./types.ts";

/** Everything the report shows about one picture. */
export interface ImageEntry {
  name: string;
  category: ImageCategory;
  originalWidth: number;
  originalHeight: number;
  /**
   * Encoder-input dimensions (<=100px long edge) — the resolution every format
   * encodes from. Layout fidelity is scored against the *original*, not these;
   * the gap between the two is this harness's own contribution and is reported
   * as its own row on the Layout tab. See aspect.ts.
   */
  smallWidth: number;
  smallHeight: number;
  originalDataUri: string;
  loResDataUri: string;
  formatResults: FormatResult[];
  harnessResults: HarnessResult[];
}

/** Average a nullable metric field across results, ignoring null/non-finite values. */
function avgMetric(
  results: FormatResult[],
  pick: (m: MetricResult) => number | null,
): number | null {
  const vals = results
    .map((r) => pick(r.metrics))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

/** Average a nullable field of the locally-computed metric set. */
function avgMetricLocal(
  results: FormatResult[],
  pick: (m: LocalMetrics) => number | null,
): number | null {
  const vals = results
    .map((r) => pick(r.local))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

/**
 * The scale the artifact metrics were measured at for one format, as `r33/g32`
 * (envelope radius / analysis grid edge). A range when the corpus produced more
 * than one, which happens whenever image shapes differ.
 *
 * Reported because neither artifact metric is comparable across decode sizes and
 * the numbers alone do not show it.
 */
function artifactScaleOf(results: FormatResult[]): string | null {
  const part = (pick: (m: LocalMetrics) => number | null, tag: string) => {
    const vals = [
      ...new Set(
        results
          .map((r) => pick(r.local))
          .filter((v): v is number => v !== null && Number.isFinite(v)),
      ),
    ].sort((a, b) => a - b);
    if (vals.length === 0) return null;
    const lo = vals[0];
    const hi = vals[vals.length - 1];
    return lo === hi ? `${tag}${lo}` : `${tag}${lo}-${hi}`;
  };
  const parts = [
    part((m) => m.ringWindowRadius, "r"),
    part((m) => m.spuriousGridEdge, "g"),
  ].filter((v): v is string => v !== null);
  return parts.length > 0 ? parts.join("/") : null;
}

/** Average a nullable field of the blurred metric set (null when not computed). */
function avgBlurredMetric(
  results: FormatResult[],
  pick: (m: MetricResult) => number | null,
): number | null {
  const vals = results
    .map((r) => (r.metricsBlurred ? pick(r.metricsBlurred) : null))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}

/**
 * Compute summary statistics for each format, optionally filtered to a subset of entries.
 * The primary metric (ΔE00) additionally gets a median, p90, and a 95%
 * bootstrap CI of the mean — a mean alone hides tail behaviour.
 */
export function computeFormatStats(
  entries: ImageEntry[],
  formatNames: string[],
  filter: (e: ImageEntry) => boolean = () => true,
): FormatStat[] {
  const filtered = entries.filter(filter);
  return formatNames.map((name) => {
    const results = filtered.flatMap((e) =>
      e.formatResults.filter((r) => r.formatName === name),
    );
    const avgSize =
      results.reduce((s, r) => s + r.encodedSizeBytes, 0) /
      (results.length || 1);

    const ciedeValues = results
      .map((r) => r.metrics.ciede2000)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const ciedeSorted = [...ciedeValues].sort((a, b) => a - b);

    const ringValues = results
      .map((r) => r.local.ringing)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const ringSorted = [...ringValues].sort((a, b) => a - b);

    // Scored per image against that image's own original, which is why this is
    // aggregated here rather than inside the adapters: an adapter sees one
    // image and cannot pair a result with the entry it came from.
    const aspects = filtered.flatMap((e) =>
      e.formatResults
        .filter((r) => r.formatName === name)
        .map((r) =>
          aspectFidelity(r.intrinsicSize, e.originalWidth, e.originalHeight),
        )
        .filter((a): a is NonNullable<typeof a> => a !== null),
    );
    // Averaged in octaves and converted once, not averaged as percentages —
    // see aspect.ts.
    const log2Sorted = aspects.map((a) => a.log2Error).sort((x, y) => x - y);
    const meanLog2 =
      log2Sorted.length > 0
        ? log2Sorted.reduce((x, y) => x + y, 0) / log2Sorted.length
        : null;
    // A format that declared no size anywhere gets a dash and the reason, never
    // a zero — a zero here would read as perfect layout fidelity.
    const absent = results.find((r) => r.intrinsicSize.kind === "absent");
    const absentReason =
      aspects.length === 0 && absent?.intrinsicSize.kind === "absent"
        ? absent.intrinsicSize.reason
        : null;

    return {
      name,
      images: results.length,
      avgSize,
      avgCiede: avgMetric(results, (m) => m.ciede2000),
      avgDssim: avgMetric(results, (m) => m.dssim),
      avgMsSsim: avgMetric(results, (m) => m.msSsim),
      avgPsnrHvsM: avgMetric(results, (m) => m.psnrHvsM),
      avgSsimulacra2: avgMetric(results, (m) => m.ssimulacra2),
      avgButteraugli: avgMetric(results, (m) => m.butteraugli),
      avgPsnr: avgMetric(results, (m) => m.psnrDb),
      avgCiedeBlurred: avgBlurredMetric(results, (m) => m.ciede2000),
      medianCiede: ciedeSorted.length > 0 ? quantile(ciedeSorted, 0.5) : null,
      p90Ciede: ciedeSorted.length > 0 ? quantile(ciedeSorted, 0.9) : null,
      ciCiede: ciedeValues.length > 0 ? bootstrapCI(ciedeValues) : null,
      avgRinging: avgMetricLocal(results, (m) => m.ringing),
      avgSpurious: avgMetricLocal(results, (m) => m.spurious),
      avgDeficit: avgMetricLocal(results, (m) => m.deficit),
      artifactScale: artifactScaleOf(results),
      p90Ringing: ringSorted.length > 0 ? quantile(ringSorted, 0.9) : null,
      avgRingArea: avgMetricLocal(results, (m) => m.ringArea),
      avgAspectErrorPct: meanLog2 !== null ? log2ToPct(meanLog2) : null,
      p90AspectErrorPct:
        log2Sorted.length > 0 ? log2ToPct(quantile(log2Sorted, 0.9)) : null,
      maxAbsReflowPx:
        aspects.length > 0
          ? Math.max(...aspects.map((a) => Math.abs(a.reflowPx)))
          : null,
      aspectImages: aspects.length,
      aspectAbsentReason: absentReason,
    };
  });
}

/**
 * Determine the image category from the filename.
 */
export function categorizeImage(fileName: string): ImageCategory {
  const base = fileName.replace(/\.[^.]+$/, "");
  if (base.startsWith("dim-")) return "Dimensions";
  // `cutout-`/`graphic-` are the curated evaluation corpora (§11.0); `alpha-`,
  // `textui-` and `illust-` are the small generated fixtures that predate them.
  if (base.startsWith("cutout-")) return "Alpha (real)";
  if (base.startsWith("graphic-")) return "Graphics";
  if (base.startsWith("alpha-")) return "Alpha";
  if (
    base.startsWith("solid-") ||
    base.startsWith("gradient-") ||
    base === "checkerboard" ||
    base === "noise"
  )
    return "Color Distribution";
  if (
    base.startsWith("saturated-") ||
    base.startsWith("near-") ||
    base === "monochrome"
  )
    return "Quantization";
  if (base.startsWith("gamut-")) return "Gamut";
  if (base.startsWith("textui-")) return "Text/UI";
  if (base.startsWith("illust-")) return "Illustration";
  if (base.startsWith("portrait-")) return "Portrait";
  if (base.startsWith("night-")) return "Night";
  // High-chroma curated photos and the Kodak suite are ordinary
  // photographs — they belong to Natural, not a category of their own.
  if (
    base.startsWith("natural-") ||
    base.startsWith("chroma-") ||
    base.startsWith("kodak")
  )
    return "Natural";
  return "Realistic";
}

/**
 * Photographic categories: the primary "natural & realistic" summary. Portrait
 * and Night are natural photographs too — they only carry their own category
 * so the report can break them out.
 */
export const PHOTO_CATEGORIES: ImageCategory[] = [
  "Natural",
  "Portrait",
  "Night",
  "Realistic",
];

/**
 * Canonical LQIP format order, used by the JSON output.
 *
 * Every ChromaHash tier is listed: `main.ts` orders columns by this array and
 * appends anything absent from it, so a missing tier would silently sort after
 * the competing formats in every table.
 */
export const FORMAT_NAMES = [
  "ChromaHash t0",
  "ChromaHash t1",
  "ChromaHash t2",
  "ThumbHash",
  "BlurHash",
  "lqip-modern",
  "unpic",
];

/** Canonical language order, used by the JSON output. */
export const LANGUAGES = [
  "Rust",
  "C",
  "TypeScript",
  "Kotlin",
  "Swift",
  "Go",
  "Python",
  "C#",
];
