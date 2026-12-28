import type {
  FormatResult,
  RdCurveJson,
  RdJson,
  RdPointJson,
} from "../types.ts";
import { RD_ANCHORS, RD_ANCHOR_GRACE, type RdVariant } from "./lineup.ts";

/** The slice of a processed image entry the R-D aggregation needs. */
interface RdEntryLike {
  formatResults: FormatResult[];
}

/**
 * Aggregate per-image results into per-family rate–distortion curves: one
 * point per variant, each the MEAN over the images that produced a result
 * (unrepresentable byte budgets fail per-image and simply don't contribute).
 */
export function computeRdCurves(
  entries: RdEntryLike[],
  variants: RdVariant[],
): RdJson {
  const curves: RdCurveJson[] = [];
  const byFamily = new Map<string, RdPointJson[]>();

  for (const variant of variants) {
    const name = variant.adapter.name;
    const results = entries.flatMap((e) =>
      e.formatResults.filter((r) => r.formatName === name),
    );
    if (results.length === 0) continue;

    const point: RdPointJson = {
      variant: name,
      bytes:
        results.reduce((s, r) => s + r.encodedSizeBytes, 0) / results.length,
      ciede2000: meanMetric(results, (r) => r.metrics.ciede2000),
      ssimulacra2: meanMetric(results, (r) => r.metrics.ssimulacra2),
      butteraugli: meanMetric(results, (r) => r.metrics.butteraugli),
      imageCount: results.length,
    };

    let points = byFamily.get(variant.family);
    if (!points) {
      points = [];
      byFamily.set(variant.family, points);
      curves.push({ format: variant.family, points });
    }
    points.push(point);
  }

  for (const curve of curves) {
    curve.points.sort((a, b) => a.bytes - b.bytes);
  }
  return { anchors: [...RD_ANCHORS], curves };
}

/** Mean of a nullable per-result metric, or null when never computed. */
function meanMetric(
  results: FormatResult[],
  pick: (r: FormatResult) => number | null,
): number | null {
  const vals = results
    .map(pick)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
}
