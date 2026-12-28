//! Linear light to 8-bit levels through a table (spec §12.6).

use std::sync::OnceLock;

use crate::constants::OutputGamut;
use crate::math_utils::{clamp01, round_half_away_from_zero};
use crate::transfer::{adobe_rgb_gamma, srgb_gamma};

/// Steps in the table; every implementation uses this many.
const STEPS: usize = 4096;

pub struct GammaTable([u8; STEPS]);

impl GammaTable {
    fn build(curve: fn(f64) -> f64) -> Self {
        Self(core::array::from_fn(|i| {
            let level = curve(i as f64 / (STEPS - 1) as f64);
            round_half_away_from_zero(clamp01(level) * 255.0) as u8
        }))
    }

    /// The table for an output gamut, built once per curve.
    pub fn shared(output: OutputGamut) -> &'static Self {
        static SRGB: OnceLock<GammaTable> = OnceLock::new();
        static ADOBE: OnceLock<GammaTable> = OnceLock::new();
        if output.uses_adobe_gamma() {
            ADOBE.get_or_init(|| Self::build(adobe_rgb_gamma))
        } else {
            SRGB.get_or_init(|| Self::build(srgb_gamma))
        }
    }

    /// The level for a linear value in `[0, 1]`.
    pub fn encode(&self, linear: f64) -> u8 {
        self.0[round_half_away_from_zero(linear * (STEPS - 1) as f64) as usize]
    }
}
