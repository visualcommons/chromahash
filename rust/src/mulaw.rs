//! µ-law companding and the odd-level code grid (spec §7.3).

#[cfg(test)]
mod tests;

use crate::math_utils::portable_pow;

/// A companded level in `[-1, 1]` to the value it stands for, also in
/// `[-1, 1]`. Levels are closer together near zero.
pub fn mu_expand(compressed: f64, mu: f64) -> f64 {
    compressed.signum() * (portable_pow(1.0 + mu, compressed.abs()) - 1.0) / mu
}

/// The codes of one bit width under one µ.
///
/// The grid has `2^bits − 1` levels, so its centre code is exactly zero. The
/// top code is never written, and reads as the highest level.
pub struct MuLaw {
    /// The value of every code, rising.
    values: Vec<f64>,
}

impl MuLaw {
    pub fn new(bits: u32, mu: f64) -> Self {
        let top = (1u32 << bits) - 2;
        let values = (0..1u32 << bits)
            .map(|code| mu_expand(code.min(top) as f64 / top as f64 * 2.0 - 1.0, mu))
            .collect();
        Self { values }
    }

    /// A grid with the given levels, for tests that need exact arithmetic.
    #[cfg(test)]
    pub fn from_values(values: Vec<f64>) -> Self {
        Self { values }
    }

    /// The highest code an encoder writes.
    pub fn max_code(&self) -> u32 {
        self.values.len() as u32 - 2
    }

    /// The code that stands for exactly zero.
    pub fn zero(&self) -> u32 {
        self.max_code() / 2
    }

    /// The code whose value, times `scale`, is nearest to `value`. A tie keeps
    /// the lower code.
    pub fn nearest(&self, value: f64, scale: f64) -> u32 {
        let codes = &self.values[..=self.max_code() as usize];
        let above = match codes.binary_search_by(|v| (v * scale).total_cmp(&value)) {
            Ok(exact) => return exact as u32,
            Err(0) => return 0,
            Err(above) => above,
        };
        let below = above - 1;
        match codes.get(above) {
            Some(v) if v * scale - value < value - codes[below] * scale => above as u32,
            _ => below as u32,
        }
    }

    /// The value in `[-1, 1]` a code stands for.
    pub fn dequantize(&self, code: u32) -> f64 {
        self.values[code as usize]
    }
}
