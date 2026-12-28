//! µ-law companding and the odd-level code grid (spec §7.3).

#[cfg(test)]
mod tests;

use crate::math_utils::{portable_ln, portable_pow, round_half_away_from_zero};

/// µ-law compress: `[-1, 1]` to `[-1, 1]`, with more room near zero.
#[cfg(test)]
pub fn mu_compress(value: f64, mu: f64) -> f64 {
    compress(value, mu, portable_ln(1.0 + mu))
}

fn compress(value: f64, mu: f64, ln_1p_mu: f64) -> f64 {
    let v = value.clamp(-1.0, 1.0);
    v.signum() * portable_ln(1.0 + mu * v.abs()) / ln_1p_mu
}

/// Inverse of [`mu_compress`].
pub fn mu_expand(compressed: f64, mu: f64) -> f64 {
    compressed.signum() * (portable_pow(1.0 + mu, compressed.abs()) - 1.0) / mu
}

/// The codes of one bit width under one µ.
///
/// The grid has `2^bits − 1` levels, so its centre code is exactly zero. The
/// top code is never written, and reads as the highest level.
pub struct MuLaw {
    mu: f64,
    ln_1p_mu: f64,
    /// The value of every code.
    values: Vec<f64>,
}

impl MuLaw {
    pub fn new(bits: u32, mu: f64) -> Self {
        let top = (1u32 << bits) - 2;
        let values = (0..1u32 << bits)
            .map(|code| mu_expand(code.min(top) as f64 / top as f64 * 2.0 - 1.0, mu))
            .collect();
        Self {
            mu,
            ln_1p_mu: portable_ln(1.0 + mu),
            values,
        }
    }

    /// The highest code an encoder writes.
    pub fn max_code(&self) -> u32 {
        self.values.len() as u32 - 2
    }

    /// The code nearest to `value` on the companded scale.
    pub fn quantize(&self, value: f64) -> u32 {
        let top = self.max_code();
        let compressed = compress(value, self.mu, self.ln_1p_mu);
        let code = round_half_away_from_zero((compressed + 1.0) / 2.0 * top as f64);
        (code as i64).clamp(0, top as i64) as u32
    }

    /// The value in `[-1, 1]` a code stands for.
    pub fn dequantize(&self, code: u32) -> f64 {
        self.values[code as usize]
    }
}
