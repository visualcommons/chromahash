//! Choosing the DC codes (spec §10).

use crate::color::oklab_to_linear_srgb;
use crate::constants::{L_DC_BITS, MAX_CHROMA_A, MAX_CHROMA_B};
use crate::header::{chroma_dc_code, dc_values, unit_code};
use crate::math_utils::clamp01;
use crate::transfer::srgb_gamma;

/// The sRGB colour a decoder shows for a flat area of an OKLAB colour.
fn shown([l, a, b]: [f64; 3]) -> [f64; 3] {
    oklab_to_linear_srgb([clamp01(l), a, b]).map(|v| srgb_gamma(clamp01(v)))
}

/// The DC codes whose decoded colour is closest to the true mean.
///
/// Rounding each channel alone can miss, because the decoder clips colours
/// outside its gamut. This tries every neighbour of the rounded codes. The
/// order is fixed and a tie keeps the earlier candidate, so the choice is the
/// same everywhere.
pub fn choose(mean: [f64; 3]) -> [u32; 3] {
    let nominal = [
        unit_code(mean[0], L_DC_BITS),
        chroma_dc_code(mean[1], MAX_CHROMA_A),
        chroma_dc_code(mean[2], MAX_CHROMA_B),
    ];
    let target = shown(mean);
    // Chroma code 0 is never written.
    let near = |code: u32, lowest: i64| {
        let code = code as i64;
        [code, code - 1, code + 1].map(|c| c.clamp(lowest, 127) as u32)
    };

    let mut best = nominal;
    let mut best_error = f64::INFINITY;
    for l in near(nominal[0], 0) {
        for a in near(nominal[1], 1) {
            for b in near(nominal[2], 1) {
                let got = shown(dc_values([l, a, b]));
                let [r, g, b_] = core::array::from_fn(|i| got[i] - target[i]);
                let error: f64 = r * r + g * g + b_ * b_;
                if error < best_error {
                    best_error = error;
                    best = [l, a, b];
                }
            }
        }
    }
    best
}
