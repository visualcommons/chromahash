//! Keeping false detail out (spec §10.4).
//!
//! A blur only mixes colours that are near each other, so a decode that shows
//! a colour outside the range found nearby has invented it: a halo, a ripple
//! or a tint. This finds how far each cell is outside.

use core::f64::consts::FRAC_1_SQRT_2;

use super::grid::Grid;
use crate::color::{linear_rgb_to_oklab, oklab_to_linear_srgb};
use crate::constants::{Gamut, REACH};
use crate::math_utils::clamp01;

/// The planes as a viewer sees them: clipped to what an sRGB screen shows.
pub fn seen(mut planes: Vec<Vec<f64>>) -> Vec<Vec<f64>> {
    for i in 0..planes[0].len() {
        let lab = [clamp01(planes[0][i]), planes[1][i], planes[2][i]];
        let shown = linear_rgb_to_oklab(oklab_to_linear_srgb(lab).map(clamp01), Gamut::Srgb);
        for (plane, v) in planes.iter_mut().zip(shown) {
            plane[i] = v;
        }
        if let Some(opacity) = planes.get_mut(3) {
            opacity[i] = clamp01(opacity[i]);
        }
    }
    planes
}

/// The lowest and highest value within [`REACH`] cells of each cell.
struct Range {
    low: Vec<f64>,
    high: Vec<f64>,
}

impl Range {
    fn new(plane: &[f64], w: usize, h: usize) -> Self {
        let near = |pick: fn(f64, f64) -> f64| {
            let window = |i: usize, n: usize| i.saturating_sub(REACH)..(i + REACH + 1).min(n);
            let rows: Vec<f64> = (0..w * h)
                .map(|i| {
                    let (x, y) = (i % w, i / w);
                    window(x, w).map(|u| plane[y * w + u]).fold(plane[i], pick)
                })
                .collect();
            (0..w * h)
                .map(|i| {
                    let (x, y) = (i % w, i / w);
                    window(y, h).map(|v| rows[v * w + x]).fold(rows[i], pick)
                })
                .collect()
        };
        Self {
            low: near(f64::min),
            high: near(f64::max),
        }
    }

    /// What brings `v` back into the range.
    fn correction(&self, i: usize, v: f64) -> f64 {
        v.clamp(self.low[i], self.high[i]) - v
    }
}

/// The colours a decode may show in each cell.
pub struct Limits {
    l: Range,
    /// a, b, and the two diagonals between them, each with its direction.
    chroma: [(Range, [f64; 2]); 4],
    opacity: Option<Range>,
}

impl Limits {
    /// `target` is the grid as [`seen`].
    pub fn new(target: &[Vec<f64>], grid: &Grid) -> Self {
        let range = |plane: &[f64]| Range::new(plane, grid.w, grid.h);
        let along = |[da, db]: [f64; 2]| {
            let plane: Vec<f64> = target[1]
                .iter()
                .zip(&target[2])
                .map(|(a, b)| a * da + b * db)
                .collect();
            (range(&plane), [da, db])
        };
        const D: f64 = FRAC_1_SQRT_2;
        Self {
            l: range(&target[0]),
            chroma: [[1.0, 0.0], [0.0, 1.0], [D, D], [D, -D]].map(along),
            opacity: target.get(3).map(|plane| range(plane)),
        }
    }

    /// What to add to each channel of cell `i` to bring it within the limits.
    /// Of the four chroma directions, only the one furthest out is corrected.
    pub fn correction(&self, i: usize, seen: &[Vec<f64>]) -> [f64; 4] {
        let (a, b) = (seen[1][i], seen[2][i]);
        // Sorting by the largest first, `min_by` keeps the first of equals.
        let (by, [da, db]) = self
            .chroma
            .each_ref()
            .map(|(range, [da, db])| (range.correction(i, a * da + b * db), [*da, *db]))
            .into_iter()
            .min_by(|(x, _), (y, _)| y.abs().total_cmp(&x.abs()))
            .expect("there are four directions");
        [
            self.l.correction(i, seen[0][i]),
            by * da,
            by * db,
            self.opacity
                .as_ref()
                .map_or(0.0, |r| r.correction(i, seen[3][i])),
        ]
    }
}
