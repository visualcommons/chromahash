//! The fixed fields every hash starts with (spec §3.1): how each value maps to
//! its code, and where the fields sit.

#[cfg(test)]
mod tests;

use crate::bits::{BitReader, BitWriter};
use crate::constants::{
    A_DC_BITS, A_SCALE_BITS, ALPHA_FLAG_BIT, B_DC_BITS, B_SCALE_BITS, FORMAT_VERSION, L_DC_BITS,
    L_SCALE_BITS, MAX_C_SCALE, MAX_CHROMA_A, MAX_CHROMA_B, MAX_L_SCALE, TIER_BITS, VERSION_BITS,
};
use crate::math_utils::{clamp_neg1_1, clamp01, round_half_away_from_zero};

/// The fields before the alpha fields and the AC codes, as codes. Channel
/// arrays are in L, a, b order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Header {
    pub tier: u8,
    pub has_alpha: bool,
    pub aspect: u8,
    pub dc: [u32; 3],
    pub scale: [u32; 3],
}

const DC_BITS: [u32; 3] = [L_DC_BITS, A_DC_BITS, B_DC_BITS];
const SCALE_BITS: [u32; 3] = [L_SCALE_BITS, A_SCALE_BITS, B_SCALE_BITS];

impl Header {
    /// Write the header at the start of a zeroed buffer, and return a writer
    /// for what follows it.
    pub fn write<'a>(&self, hash: &'a mut [u8]) -> BitWriter<'a> {
        // The alpha flag is the last field of byte 0 but for a reserved 0 bit.
        BitWriter::new(hash, ALPHA_FLAG_BIT as usize).put(1, self.has_alpha as u32);
        let mut out = BitWriter::new(hash, 0);
        out.put(VERSION_BITS, FORMAT_VERSION as u32);
        out.put(TIER_BITS, self.tier as u32);
        let mut out = BitWriter::new(hash, 8);
        out.put(8, self.aspect as u32);
        for (bits, code) in DC_BITS.into_iter().zip(self.dc) {
            out.put(bits, code);
        }
        for (bits, code) in SCALE_BITS.into_iter().zip(self.scale) {
            out.put(bits, code);
        }
        out
    }

    /// Read the header of a hash [`crate::ChromaHash::from_bytes`] accepted,
    /// and return a reader for what follows it.
    pub fn read(hash: &[u8]) -> (Self, BitReader<'_>) {
        let mut rest = BitReader::new(hash, 16);
        let header = Self {
            tier: (hash[0] >> VERSION_BITS) & ((1 << TIER_BITS) - 1),
            has_alpha: (hash[0] >> ALPHA_FLAG_BIT) & 1 == 1,
            aspect: hash[1],
            dc: DC_BITS.map(|bits| rest.take(bits)),
            scale: SCALE_BITS.map(|bits| rest.take(bits)),
        };
        (header, rest)
    }

    /// The mean colour the DC codes stand for, in OKLAB.
    pub fn mean_oklab(&self) -> [f64; 3] {
        dc_values(self.dc)
    }

    /// The largest AC magnitude of each channel.
    pub fn scales(&self) -> [f64; 3] {
        [
            scale_value(self.scale[0], L_SCALE_BITS, MAX_L_SCALE),
            scale_value(self.scale[1], A_SCALE_BITS, MAX_C_SCALE),
            scale_value(self.scale[2], B_SCALE_BITS, MAX_C_SCALE),
        ]
    }
}

/// Code for a value in `[0, 1]`; anything outside is clamped.
pub fn unit_code(value: f64, bits: u32) -> u32 {
    round_half_away_from_zero(((1u32 << bits) - 1) as f64 * clamp01(value)) as u32
}

/// Inverse of [`unit_code`].
pub fn unit_value(code: u32, bits: u32) -> f64 {
    code as f64 / ((1u32 << bits) - 1) as f64
}

/// The scale a scale code stands for.
pub fn scale_value(code: u32, bits: u32, max: f64) -> f64 {
    unit_value(code, bits) * max
}

/// Code for a chroma mean in `[-max, max]`, with 64 standing for zero.
pub fn chroma_dc_code(value: f64, max: f64) -> u32 {
    round_half_away_from_zero(64.0 + 63.0 * clamp_neg1_1(value / max)) as u32
}

/// The OKLAB colour of a triple of DC codes.
pub fn dc_values([l, a, b]: [u32; 3]) -> [f64; 3] {
    let chroma = |code: u32, max: f64| (code as f64 - 64.0) / 63.0 * max;
    [
        unit_value(l, L_DC_BITS),
        chroma(a, MAX_CHROMA_A),
        chroma(b, MAX_CHROMA_B),
    ]
}
