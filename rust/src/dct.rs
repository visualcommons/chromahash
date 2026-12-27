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

/// The transform of a whole raster, for the encoder. It works along rows and
/// then columns, so it costs little more than reading the raster.
pub struct Transform<'a> {
    w: usize,
    h: usize,
    coeffs: &'a [(usize, usize)],
    cos_x: CosTable,
    cos_y: CosTable,
}

impl<'a> Transform<'a> {
    pub fn new(w: usize, h: usize, coeffs: &'a [(usize, usize)]) -> Self {
        let (cos_x, cos_y) = CosTable::pair(w, h, coeffs);
        Self {
            w,
            h,
            coeffs,
            cos_x,
            cos_y,
        }
    }

    /// How many horizontal frequencies the tables hold.
    fn across(&self) -> usize {
        self.cos_x.values.len() / self.w
    }

    fn fits(&self, (cx, cy): (usize, usize)) -> bool {
        cx < self.w && cy < self.h
    }

    /// A channel's mean and its first `count` coefficients (spec §6.1). One
    /// the raster cannot represent is exactly 0.
    pub fn forward(&self, plane: &[f64], count: usize) -> (f64, Vec<f64>) {
        let across = self.across();
        let rows: Vec<f64> = plane
            .chunks_exact(self.w)
            .flat_map(|row| {
                (0..across).map(|cx| {
                    let mut sum = 0.0;
                    for (v, c) in row.iter().zip(self.cos_x.row(cx)) {
                        sum += v * c;
                    }
                    sum
                })
            })
            .collect();
        let at = |cx: usize, cy: usize| {
            let mut sum = 0.0;
            for (y, c) in self.cos_y.row(cy).iter().enumerate() {
                sum += rows[y * across + cx] * c;
            }
            sum / (self.w * self.h) as f64
        };
        let ac = self.coeffs[..count]
            .iter()
            .map(|&(cx, cy)| if self.fits((cx, cy)) { at(cx, cy) } else { 0.0 })
            .collect();
        (at(0, 0), ac)
    }

    /// The raster of a channel.
    pub fn inverse(&self, dc: f64, ac: &[f64]) -> Vec<f64> {
        let across = self.across();
        let mut rows = vec![0.0; self.h * across];
        for (&v, &(cx, cy)) in ac.iter().zip(self.coeffs) {
            if !self.fits((cx, cy)) {
                continue;
            }
            let v = v * if cx > 0 { 2.0 } else { 1.0 } * if cy > 0 { 2.0 } else { 1.0 };
            for (y, c) in self.cos_y.row(cy).iter().enumerate() {
                rows[y * across + cx] += v * c;
            }
        }
        let mut plane = Vec::with_capacity(self.w * self.h);
        for row in rows.chunks_exact(across) {
            for x in 0..self.w {
                let mut value = dc;
                for (cx, v) in row.iter().enumerate() {
                    value += v * self.cos_x.at(cx, x);
                }
                plane.push(value);
            }
        }
        plane
    }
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
