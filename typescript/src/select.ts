/**
 * The size a hash renders at, and which frequencies it carries
 * (`rust/src/aspect.rs`, `select.rs`).
 */

import { BASE_LONG_EDGE, COMPACT_TIER, renderLevel } from "./header.ts";
import { portablePow, roundHalfAwayFromZero } from "./math.ts";

/** Decode aspect ratio from byte. Per spec §8.1. */
function decodeAspect(byte: number): number {
  return portablePow(2.0, (byte / 255.0) * 8.0 - 4.0);
}

/** Base (render-level-0) output size from an aspect byte. Per spec §8.2. */
function baseOutputSize(byte: number): [number, number] {
  const ratio = decodeAspect(byte);
  if (ratio > 1.0) {
    const h = Math.max(roundHalfAwayFromZero(BASE_LONG_EDGE / ratio), 1.0);
    return [BASE_LONG_EDGE, h];
  }
  const w = Math.max(roundHalfAwayFromZero(BASE_LONG_EDGE * ratio), 1.0);
  return [w, BASE_LONG_EDGE];
}

/**
 * Natural output size for an aspect byte at a tier. The base size is scaled by
 * a **bit shift** on the tier's render level — not re-derived from
 * `32·2^level / ratio`, which disagrees for non-power-of-two ratios (§8.2).
 */
export function decodeOutputSize(byte: number, tier: number): [number, number] {
  const [w, h] = baseOutputSize(byte);
  const level = renderLevel(tier);
  return [w << level, h << level];
}

/** A frequency pair `[cx, cy]`. */
export type Frequency = readonly [cx: number, cy: number];

const SEL_Q = 12;
const SEL_ONE = 1 << SEL_Q;
/**
 * Weights in Q12 against diagonals and against `cx`. Tier 0 uses 1.2 and 0.15;
 * the others favour no direction.
 */
const COMPACT_WEIGHTS = [4915, 614] as const;
const NO_WEIGHTS = [0, 0] as const;

/**
 * The integer sort key of one frequency (spec §6.2). Every step stays under
 * 2^53, so a `number` holds it exactly.
 */
function selectionKey(px: number, py: number, tier: number): number {
  const [aniso, hv] = tier === COMPACT_TIER ? COMPACT_WEIGHTS : NO_WEIGHTS;
  const s = px * px;
  const t = py * py;
  const p = s + t;
  // Truncate toward zero, as the reference's integer division does.
  const x = Math.trunc(((s - t) * SEL_ONE) / p);
  const u =
    (SEL_ONE + aniso) * SEL_ONE - Math.floor((aniso * x * x) / SEL_ONE);
  const v = SEL_ONE * SEL_ONE + hv * x;
  return p * Math.floor((u * v) / 2 ** 32);
}

/**
 * The first `need` frequencies of an (aspect byte, tier) in transmission order.
 * Every channel takes a prefix of this one list.
 */
export function selectionOrder(
  aspect: number,
  tier: number,
  need: number,
): Frequency[] {
  const [w, h] = decodeOutputSize(aspect, tier);
  const entries: Array<[key: number, cx: number, cy: number]> = [];
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      if (cx === 0 && cy === 0) continue;
      entries.push([selectionKey(cx * h, cy * w, tier), cx, cy]);
    }
  }
  entries.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
  return entries.slice(0, need).map(([, cx, cy]) => [cx, cy]);
}
