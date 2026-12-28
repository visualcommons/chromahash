/**
 * The format constants, the fields every hash starts with, and the validation
 * both entry points share (`rust/src/constants/mod.rs`, `header.rs`).
 *
 * Separate from `./decode` so that `./index` can validate a hash without the
 * render code, and from `./index` so that the decoder needs no WebAssembly.
 */

/** Wire-format generation this module implements. */
export const FORMAT_VERSION = 1;
const VERSION_BITS = 3;
const TIER_BITS = 3;
const ALPHA_FLAG_BIT = 6;
const RESERVED_FLAG_BIT = 7;

/** 21 bytes, rendered at the default tier's size. */
export const COMPACT_TIER = 0;
/** 32 bytes. */
export const DEFAULT_TIER = 1;
/** 108 bytes, or 103 with alpha. Codes 3 to 7 are reserved. */
export const MAX_TIER = 2;

/** How many AC codes a channel has, and how many bits each takes. */
export interface AcField {
  readonly count: number;
  readonly bits: number;
}

/** The AC codes of one hash. `c` applies to each of the two chroma channels. */
export interface AcLayout {
  readonly l: AcField;
  readonly c: AcField;
  readonly alpha: AcField;
}

type Pair = readonly [count: number, bits: number];

function layout(l: Pair, c: Pair, alpha: Pair): AcLayout {
  const field = ([count, bits]: Pair): AcField => ({ count, bits });
  return { l: field(l), c: field(c), alpha: field(alpha) };
}

/** AC layouts by tier, opaque and then with alpha (spec §3.2). */
const LAYOUTS: ReadonlyArray<readonly [AcLayout, AcLayout]> = [
  [layout([19, 4], [6, 3], [0, 3]), layout([12, 4], [1, 3], [16, 3])],
  [layout([28, 4], [15, 3], [0, 3]), layout([22, 4], [3, 3], [28, 3])],
  [layout([104, 5], [36, 4], [0, 3]), layout([88, 4], [12, 3], [112, 3])],
];

/** The AC layout of a tier. Throws for a reserved code. */
export function acLayout(tier: number, hasAlpha: boolean): AcLayout {
  const row = LAYOUTS[tier];
  if (row === undefined) throw new Error(`reserved ChromaHash tier ${tier}`);
  return row[hasAlpha ? 1 : 0];
}

/** Long edge of the natural render at level 0, in pixels. */
export const BASE_LONG_EDGE = 32;

/** How many times the natural render size doubles at a tier. */
export function renderLevel(tier: number): number {
  return Math.max(0, tier - 1);
}

/** Descriptor byte and aspect byte. */
const DESCRIPTOR_BITS = 16;
/** Field widths in L, a, b order. */
const DC_BITS = [7, 7, 7] as const;
const SCALE_BITS = [6, 6, 5] as const;
/** Present only with alpha. */
const ALPHA_DC_BITS = 5;
const ALPHA_SCALE_BITS = 4;
/** Everything before the alpha fields and the AC codes. */
const PREFIX_BITS = 54;

const MAX_CHROMA_A = 0.35;
const MAX_CHROMA_B = 0.33;
const MAX_L_SCALE = 0.5;
const MAX_C_SCALE = 0.125;
const MAX_ALPHA_SCALE = 0.5;

/** Reads consecutive fields, least significant bit first (spec §12.6). */
export class BitReader {
  private readonly bytes: Uint8Array;
  private at: number;

  constructor(bytes: Uint8Array, at: number) {
    this.bytes = bytes;
    this.at = at;
  }

  take(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i++) {
      const bit = this.at + i;
      value |= (((this.bytes[bit >> 3] ?? 0) >> (bit & 7)) & 1) << i;
    }
    this.at += count;
    return value;
  }
}

/** A channel's mean and its largest AC magnitude. */
export interface Level {
  readonly dc: number;
  readonly scale: number;
}

/** The fixed fields, as values, and a reader standing on the first AC code. */
export interface Header {
  readonly l: Level;
  readonly a: Level;
  readonly b: Level;
  readonly alpha: Level | null;
  readonly rest: BitReader;
}

/** Read the fixed fields of a hash {@link assertHash} accepted (spec §3.1). */
export function readHeader(hash: Uint8Array): Header {
  const rest = new BitReader(hash, DESCRIPTOR_BITS);
  const unit = (bits: number) => rest.take(bits) / ((1 << bits) - 1);
  const chroma = (bits: number, max: number) =>
    ((rest.take(bits) - 64) / 63) * max;
  // Written out in the order the fields are stored.
  const lDc = unit(DC_BITS[0]);
  const aDc = chroma(DC_BITS[1], MAX_CHROMA_A);
  const bDc = chroma(DC_BITS[2], MAX_CHROMA_B);
  const l = { dc: lDc, scale: unit(SCALE_BITS[0]) * MAX_L_SCALE };
  const a = { dc: aDc, scale: unit(SCALE_BITS[1]) * MAX_C_SCALE };
  const b = { dc: bDc, scale: unit(SCALE_BITS[2]) * MAX_C_SCALE };
  const alpha = readHasAlpha(hash)
    ? {
        dc: unit(ALPHA_DC_BITS),
        scale: unit(ALPHA_SCALE_BITS) * MAX_ALPHA_SCALE,
      }
    : null;
  return { l, a, b, alpha, rest };
}

/**
 * Whether a version and tier code are decodable (spec §2.6). Version 1 changed
 * only what tiers 1 and 2 mean, so version 0 still holds at tier 0.
 */
function isReadable(version: number, tier: number): boolean {
  return version === FORMAT_VERSION || (version === 0 && tier === COMPACT_TIER);
}

/** Format version from byte 0 (bits 0..3). */
export function readVersion(hash: Uint8Array): number {
  return (hash[0] ?? 0) & ((1 << VERSION_BITS) - 1);
}

/** Tier code from byte 0 (bits 3..6). */
export function readTier(hash: Uint8Array): number {
  return ((hash[0] ?? 0) >> VERSION_BITS) & ((1 << TIER_BITS) - 1);
}

/** Alpha flag from byte 0 (bit 6). */
export function readHasAlpha(hash: Uint8Array): boolean {
  return (((hash[0] ?? 0) >> ALPHA_FLAG_BIT) & 1) === 1;
}

/** Aspect byte (byte 1). */
export function readAspect(hash: Uint8Array): number {
  return hash[1] ?? 0;
}

/** Length in bytes of a hash of a valid tier (spec §3.5). */
export function bodyLenBytes(tier: number, hasAlpha: boolean): number {
  const { l, c, alpha } = acLayout(tier, hasAlpha);
  const field = ({ count, bits }: AcField) => count * bits;
  const alphaHeader = hasAlpha ? ALPHA_DC_BITS + ALPHA_SCALE_BITS : 0;
  const ac = field(l) + 2 * field(c) + field(alpha);
  return Math.ceil((PREFIX_BITS + alphaHeader + ac) / 8);
}

/**
 * Validate the descriptor and the exact byte length. Per spec §2.6: a hash that
 * passes these checks is guaranteed to decode, so every public entry point
 * validates before rendering rather than producing garbage downstream.
 */
export function assertHash(hash: Uint8Array): void {
  if (hash.length < 2) {
    throw new Error(
      `ChromaHash is too short to carry a descriptor: ${hash.length} bytes`,
    );
  }
  const version = readVersion(hash);
  const tier = readTier(hash);
  if (!isReadable(version, tier)) {
    throw new Error(
      `unsupported ChromaHash wire-format generation ${version} at tier ${tier} (this build implements ${FORMAT_VERSION})`,
    );
  }
  if (tier > MAX_TIER) {
    throw new Error(
      `invalid ChromaHash tier code ${tier} (valid: 0..=${MAX_TIER})`,
    );
  }
  if ((((hash[0] ?? 0) >> RESERVED_FLAG_BIT) & 1) !== 0) {
    throw new Error("ChromaHash reserved flag must be 0");
  }
  const expected = bodyLenBytes(tier, readHasAlpha(hash));
  if (hash.length !== expected) {
    throw new Error(
      `ChromaHash length ${hash.length} disagrees with its descriptor (tier ${tier} implies ${expected} bytes)`,
    );
  }
}

/**
 * Whether this module decodes this hash's format version at its tier.
 *
 * {@link assertHash} checks this too; this is for callers who want to know
 * without an exception.
 */
export function isVersionSupported(hash: Uint8Array): boolean {
  return hash.length >= 2 && isReadable(readVersion(hash), readTier(hash));
}
