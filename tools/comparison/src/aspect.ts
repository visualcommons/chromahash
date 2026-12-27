/**
 * How far the shape a format declares is from the original's, and how far that
 * makes a page move when the real picture loads. Every other score stretches
 * the decode back to the original's shape first, so none of them can see it.
 *
 * It is measured against the original, although the formats see a copy at most
 * 100 px long, whose own rounding already moves the shape a little.
 * {@link encoderInputFloor} reports that part.
 */

import type { AspectFidelity, IntrinsicSize } from "./types.ts";

/**
 * Container width the reflow figure is quoted for. 1000 px is a plain
 * full-width content column, so the number reads as "this many pixels of the
 * page jump when the real image arrives".
 */
export const REFLOW_CONTAINER_PX = 1000;

/**
 * Score one format's declared size against the shape it was handed.
 *
 * Returns null when the format declares no size, or when either shape is
 * degenerate — never a zero, which would read as a perfect score.
 */
export function aspectFidelity(
  intrinsic: IntrinsicSize,
  targetWidth: number,
  targetHeight: number,
): AspectFidelity | null {
  if (intrinsic.kind === "absent") return null;
  const { width, height } = intrinsic;
  if (!(width > 0) || !(height > 0)) return null;
  if (!(targetWidth > 0) || !(targetHeight > 0)) return null;

  const arDeclared = width / height;
  const arTarget = targetWidth / targetHeight;
  const log2Error = Math.abs(Math.log2(arDeclared / arTarget));
  const errorPct = (2 ** log2Error - 1) * 100;
  // Height a consumer reserves from the declared shape, minus the height the
  // real image needs, both at the same container width.
  const reflowPx = REFLOW_CONTAINER_PX * (1 / arTarget - 1 / arDeclared);

  return { log2Error, errorPct, reflowPx };
}

/**
 * This harness's own contribution to every aspect error below: how far the
 * ≤100px encoder input's shape already is from the original's, before any
 * format sees it. Rendered as a reference row so the formats' figures can be
 * read net of it.
 */
export function encoderInputFloor(
  inputWidth: number,
  inputHeight: number,
  originalWidth: number,
  originalHeight: number,
): AspectFidelity | null {
  return aspectFidelity(
    { kind: "declared", width: inputWidth, height: inputHeight },
    originalWidth,
    originalHeight,
  );
}

/** Convert one aggregated octave figure to the report's percent convention. */
export function log2ToPct(log2Error: number): number {
  return (2 ** log2Error - 1) * 100;
}

/**
 * The disclosure the report must carry beside any ChromaHash aspect number.
 *
 * Kept here, beside the computation, so the caveat cannot drift away from the
 * thing it describes.
 */
export const CHROMAHASH_RASTER_CAVEAT =
  "For ChromaHash this measures the render grid, not the aspect byte. The byte " +
  "quantizes log₂(ratio) to within ±1.09% (spec §8.1), but the base grid rounds " +
  "to integers at a 32px long edge — 32 × round(32 / ratio) — and that rounding, " +
  "not the field, dominates: a 3:2 source decodes to 32×21 = 1.5238, which is " +
  "1.59% off. §8.2 defines the higher tiers as a bit shift of the already-rounded " +
  "base size, so every tier reports the same aspect error. A consumer that " +
  "reserves layout from the decoded ratio gets the 1.09% figure; one that reserves " +
  "it from the decoded raster — which is what an <img> receives — gets this one.";
