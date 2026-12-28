/**
 * How far the shape a format declares is from the original's, and how far that
 * makes a page move when the real picture loads. Every other score stretches
 * the decode back to the original's shape first, so none of them can see it.
 *
 * It is measured against the original, although the formats see a copy at most
 * 100 px long, whose own rounding already moves the shape a little.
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

/** Convert one aggregated octave figure to a percentage. */
export function log2ToPct(log2Error: number): number {
  return (2 ** log2Error - 1) * 100;
}
