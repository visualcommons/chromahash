//! The forward and inverse cosine transforms over chosen frequencies.

#[cfg(test)]
mod tests;

use std::f64::consts::PI;

use crate::math_utils::portable_cos;

/// `cos(π/dim · freq · (pos + 0.5))` for every frequency below `freqs`, in one
/// array with a row of `dim` per frequency (spec §12.6).
pub struct CosTable {
    dim: usize,
    values: Vec<f64>,
}

impl CosTable {
    pub fn new(dim: usize, freqs: usize) -> Self {
        let mut values = Vec::with_capacity(dim * freqs);
        for freq in 0..freqs {
            for pos in 0..dim {
                values.push(portable_cos(
                    PI / dim as f64 * freq as f64 * (pos as f64 + 0.5),
                ));
            }
        }
        Self { dim, values }
    }

    /// Tables for both axes of a `w` × `h` raster, covering every frequency in
    /// `coeffs` that the raster can represent.
    pub fn pair(w: usize, h: usize, coeffs: &[(usize, usize)]) -> (Self, Self) {
        let max_cx = coeffs.iter().map(|&(cx, _)| cx).max().unwrap_or(0);
        let max_cy = coeffs.iter().map(|&(_, cy)| cy).max().unwrap_or(0);
        (
            Self::new(w, (max_cx + 1).min(w)),
            Self::new(h, (max_cy + 1).min(h)),
        )
    }

    fn row(&self, freq: usize) -> &[f64] {
        &self.values[freq * self.dim..][..self.dim]
    }

    #[inline]
    fn at(&self, freq: usize, pos: usize) -> f64 {
        self.values[freq * self.dim + pos]
    }
}

/// One channel in the frequency domain.
pub struct Spectrum {
    /// The channel's mean.
    pub dc: f64,
    /// One value per chosen frequency.
    pub ac: Vec<f64>,
    /// The largest `|ac|`, or 0 for a channel that is constant.
    pub scale: f64,
}

/// Coefficients computed together in one pass over the pixels.
const LANES: usize = 4;

/// Forward DCT of a `w` × `h` channel over `coeffs` (spec §10).
///
/// A frequency the raster cannot represent is exactly 0. A channel that is
/// constant up to rounding noise has every AC exactly 0, so the noise is never
/// scaled up into codes that differ between platforms.
///
/// Each lane sums one coefficient's terms in pixel order, so the result is the
/// same as computing the coefficients one at a time.
pub fn forward(
    channel: &[f64],
    (w, h): (usize, usize),
    coeffs: &[(usize, usize)],
    (cos_x, cos_y): (&CosTable, &CosTable),
) -> Spectrum {
    let pixels = (w * h) as f64;
    let dc = channel.iter().sum::<f64>() / pixels;
    let mut ac = vec![0.0; coeffs.len()];
    let live: Vec<usize> = (0..coeffs.len())
        .filter(|&j| coeffs[j].0 < w && coeffs[j].1 < h)
        .collect();

    // Each group's cos_x rows, interleaved. A short group leaves stale lanes,
    // which are computed and dropped.
    let mut lanes_x = vec![[0.0; LANES]; w];
    for group in live.chunks(LANES) {
        for (k, &j) in group.iter().enumerate() {
            for (lanes, &c) in lanes_x.iter_mut().zip(cos_x.row(coeffs[j].0)) {
                lanes[k] = c;
            }
        }
        let mut sums = [0.0; LANES];
        for (y, row) in channel.chunks_exact(w).enumerate() {
            let mut fy = [0.0; LANES];
            for (k, &j) in group.iter().enumerate() {
                fy[k] = cos_y.at(coeffs[j].1, y);
            }
            for (&value, fx) in row.iter().zip(&lanes_x) {
                for k in 0..LANES {
                    sums[k] += value * fx[k] * fy[k];
                }
            }
        }
        for (&j, sum) in group.iter().zip(sums) {
            ac[j] = sum / pixels;
        }
    }

    let mut scale = ac.iter().fold(0.0f64, |m, v| m.max(v.abs()));
    if scale < 1e-10 {
        ac.fill(0.0);
        scale = 0.0;
    }
    Spectrum { dc, ac, scale }
}

/// Inverse DCT at one pixel (spec §12.6). The factors stay separate so that
/// every implementation multiplies in the same order.
#[inline]
pub fn inverse_at(
    dc: f64,
    ac: &[f64],
    coeffs: &[(usize, usize)],
    (x, y): (usize, usize),
    (cos_x, cos_y): (&CosTable, &CosTable),
) -> f64 {
    let mut value = dc;
    for (&v, &(cx, cy)) in ac.iter().zip(coeffs) {
        let cx_factor = if cx > 0 { 2.0 } else { 1.0 };
        let cy_factor = if cy > 0 { 2.0 } else { 1.0 };
        value += v * cos_x.at(cx, x) * cos_y.at(cy, y) * cx_factor * cy_factor;
    }
    value
}
