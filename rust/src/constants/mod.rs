//! Every constant of the wire format. `spec/constants.py` holds the same values.

mod color;
#[cfg(test)]
mod tests;

pub use color::{Gamut, OutputGamut, UnsupportedOutputGamut};
pub(crate) use color::{M2, M2_INV};

/// Wire-format generation, stored in the `version` field of byte 0. See
/// [`is_readable`] for what a decoder accepts.
pub const FORMAT_VERSION: u8 = 1;

/// Width of the byte-0 `version` field (bits 0..3).
pub const VERSION_BITS: u32 = 3;
/// Width of the byte-0 `tier` field (bits 3..6).
pub const TIER_BITS: u32 = 3;
/// Bit position of the `hasAlpha` flag within byte 0.
pub const ALPHA_FLAG_BIT: u32 = 6;
/// Bit position of the reserved flag within byte 0, which must be 0.
pub const RESERVED_FLAG_BIT: u32 = 7;

/// The compact tier: 21 bytes, rendered at the default tier's size.
pub const COMPACT_TIER: u8 = 0;
/// The default tier: exactly 32 bytes.
pub const DEFAULT_TIER: u8 = 1;
/// The highest tier code: 108 bytes, or 103 with alpha. Codes 3 to 7 are
/// reserved.
pub const MAX_TIER: u8 = 2;

/// Is `tier` a code this format defines?
#[inline]
pub const fn is_valid_tier(tier: u8) -> bool {
    tier <= MAX_TIER
}

/// How many times the natural render size doubles at a tier. The compact tier
/// renders at the default tier's size, so codes 0 and 1 share level 0.
#[inline]
pub const fn render_level(tier: u8) -> u8 {
    tier.saturating_sub(1)
}

/// Long edge of the natural render at level 0, in pixels.
pub const BASE_LONG_EDGE: u32 = 32;

/// Descriptor byte and aspect byte.
pub const DESCRIPTOR_BITS: u32 = 16;
/// DC field widths.
pub const L_DC_BITS: u32 = 7;
pub const A_DC_BITS: u32 = 7;
pub const B_DC_BITS: u32 = 7;
/// AC scale field widths.
pub const L_SCALE_BITS: u32 = 6;
pub const A_SCALE_BITS: u32 = 6;
pub const B_SCALE_BITS: u32 = 5;
/// Alpha DC and scale field widths, present only with alpha.
pub const ALPHA_DC_BITS: u32 = 5;
pub const ALPHA_SCALE_BITS: u32 = 4;

/// Everything before the alpha fields and the AC codes: 54 bits.
pub const PREFIX_BITS: u32 = DESCRIPTOR_BITS
    + L_DC_BITS
    + A_DC_BITS
    + B_DC_BITS
    + L_SCALE_BITS
    + A_SCALE_BITS
    + B_SCALE_BITS;

/// Largest chroma DC the header can hold. These reach the OKLAB hull of sRGB,
/// Display P3 and Adobe RGB together, so wide-gamut colours are not cut short.
pub const MAX_CHROMA_A: f64 = 0.35;
pub const MAX_CHROMA_B: f64 = 0.33;
/// Largest AC scale each channel's scale field can hold.
pub const MAX_L_SCALE: f64 = 0.5;
pub const MAX_C_SCALE: f64 = 0.125;
pub const MAX_ALPHA_SCALE: f64 = 0.5;

/// µ-law parameter of luma and alpha codes, and of chroma codes.
pub const MU_L: f64 = 5.0;
pub const MU_C: f64 = 8.0;

/// How the encoder keeps false detail out (spec §10.4). A decoder uses none of
/// these.
///
/// The number of times it corrects its first attempt.
pub const CORRECTIONS: usize = 8;
/// How far "nearby" reaches, in cells.
pub const REACH: usize = 8;
/// How much worse false detail is than an error of the same size.
pub const FALSE_DETAIL_WEIGHT: f64 = 64.0;
/// How strongly each tier fades its finest detail at the start. A channel's
/// last coefficient is multiplied by `exp(-TAPER)`.
pub const TAPER: [f64; 3] = [0.1, 0.1, 0.75];

/// Each tier's selection-order weights in Q12 (spec §6.2), against diagonals
/// and against `cx`. Tier 0 uses 1.2 and 0.15; the others favour no direction.
pub const SEL_WEIGHTS_Q12: [(i64, i64); 3] = [(4915, 614), (0, 0), (0, 0)];

/// Whether this build decodes a version and tier code (spec §2.6). Version 1
/// changed only what tiers 1 and 2 mean, so version 0 still holds at tier 0.
pub fn is_readable(version: u8, tier: u8) -> bool {
    version == FORMAT_VERSION || (version, tier) == (0, COMPACT_TIER)
}

/// How many AC codes a channel has, and how many bits each takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AcField {
    pub count: usize,
    pub bits: u32,
}

/// The AC codes of one hash. `c` applies to each of the two chroma channels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AcLayout {
    pub l: AcField,
    pub c: AcField,
    pub alpha: AcField,
}

const fn layout(l: (usize, u32), c: (usize, u32), alpha: (usize, u32)) -> AcLayout {
    AcLayout {
        l: AcField {
            count: l.0,
            bits: l.1,
        },
        c: AcField {
            count: c.0,
            bits: c.1,
        },
        alpha: AcField {
            count: alpha.0,
            bits: alpha.1,
        },
    }
}

/// AC layouts by tier, opaque first and then with alpha (spec §3.2).
const LAYOUTS: [[AcLayout; 2]; MAX_TIER as usize + 1] = [
    [
        layout((19, 4), (6, 3), (0, 3)),
        layout((12, 4), (1, 3), (16, 3)),
    ],
    [
        layout((28, 4), (15, 3), (0, 3)),
        layout((22, 4), (3, 3), (28, 3)),
    ],
    [
        layout((104, 5), (36, 4), (0, 3)),
        layout((88, 4), (12, 3), (112, 3)),
    ],
];

/// The AC layout of a valid tier.
#[inline]
pub(crate) fn ac_layout(has_alpha: bool, tier: u8) -> &'static AcLayout {
    &LAYOUTS[tier as usize][has_alpha as usize]
}

/// Length in bytes of a hash of a valid tier. The last byte's spare bits are 0.
pub(crate) fn body_len_bytes(has_alpha: bool, tier: u8) -> usize {
    let AcLayout { l, c, alpha } = ac_layout(has_alpha, tier);
    let field = |f: &AcField| f.count * f.bits as usize;
    let alpha_header = if has_alpha {
        ALPHA_DC_BITS + ALPHA_SCALE_BITS
    } else {
        0
    };
    let bits = (PREFIX_BITS + alpha_header) as usize + field(l) + 2 * field(c) + field(alpha);
    bits.div_ceil(8)
}
