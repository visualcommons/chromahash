//! The picture averaged down to what a hash can show (spec §10.2).

use std::sync::OnceLock;

use crate::color::linear_rgb_to_oklab;
use crate::constants::Gamut;
use crate::transfer::{adobe_rgb_eotf, bt2020_pq_eotf, prophoto_rgb_eotf, srgb_eotf};

/// L, a and b, and opacity if any pixel is not opaque, on a small grid.
pub struct Grid {
    pub w: usize,
    pub h: usize,
    pub channels: Vec<Vec<f64>>,
}

pub(super) fn build_linear_table(gamut: Gamut) -> [f64; 256] {
    core::array::from_fn(|i| {
        let x = i as f64 / 255.0;
        match gamut {
            Gamut::Srgb | Gamut::DisplayP3 => srgb_eotf(x),
            Gamut::AdobeRgb => adobe_rgb_eotf(x),
            Gamut::ProPhotoRgb => prophoto_rgb_eotf(x),
            Gamut::Bt2020 => bt2020_pq_eotf(x),
        }
    })
}

/// 8-bit level to linear light, built once per transfer curve.
pub(super) fn linear_table(gamut: Gamut) -> &'static [f64; 256] {
    static SRGB: OnceLock<[f64; 256]> = OnceLock::new();
    static ADOBE: OnceLock<[f64; 256]> = OnceLock::new();
    static PROPHOTO: OnceLock<[f64; 256]> = OnceLock::new();
    static PQ: OnceLock<[f64; 256]> = OnceLock::new();
    let table = match gamut {
        Gamut::Srgb | Gamut::DisplayP3 => &SRGB,
        Gamut::AdobeRgb => &ADOBE,
        Gamut::ProPhotoRgb => &PROPHOTO,
        Gamut::Bt2020 => &PQ,
    };
    table.get_or_init(|| build_linear_table(gamut))
}

/// The cells each of `n` pixels falls in, and its share of each, when the line
/// is divided into `cells` equal cells. A cell's shares add up to `n`.
pub(super) fn shares(n: usize, cells: usize) -> Vec<Vec<(usize, f64)>> {
    // 64 bits, because the products pass 2^32 on a very long line.
    let (n, cells) = (n as u64, cells as u64);
    (0..n)
        .map(|pixel| {
            let (from, to) = (pixel * cells, (pixel + 1) * cells);
            (from / n..to.div_ceil(n))
                .map(|cell| {
                    let share = to.min((cell + 1) * n) - from.max(cell * n);
                    (cell as usize, share as f64)
                })
                .collect()
        })
        .collect()
}

/// Red, green and blue in linear light, weighted by opacity, and opacity:
/// their averages over each cell.
fn average(
    rgba: &[u8],
    (w, h): (usize, usize),
    (gw, gh): (usize, usize),
    gamut: Gamut,
) -> Vec<[f64; 4]> {
    let linear = linear_table(gamut);
    let across = shares(w, gw);
    let mut cells = vec![[0.0f64; 4]; gw * gh];
    let mut line = vec![[0.0f64; 4]; gw];
    for (pixels, down) in rgba.chunks_exact(w * 4).zip(shares(h, gh)) {
        line.fill([0.0; 4]);
        for (px, parts) in pixels.chunks_exact(4).zip(&across) {
            let alpha = px[3] as f64 / 255.0;
            let light = [px[0], px[1], px[2]].map(|v| linear[v as usize] * alpha);
            let value = [light[0], light[1], light[2], alpha];
            for &(cell, share) in parts {
                for (sum, v) in line[cell].iter_mut().zip(value) {
                    *sum += share * v;
                }
            }
        }
        for (row, share) in down {
            for (cell, part) in cells[row * gw..].iter_mut().zip(&line) {
                for (sum, v) in cell.iter_mut().zip(part) {
                    *sum += share * v;
                }
            }
        }
    }
    let area = (w * h) as f64;
    for cell in &mut cells {
        *cell = cell.map(|v| v / area);
    }
    cells
}

impl Grid {
    /// Average a `w` × `h` picture onto a grid no larger than itself.
    ///
    /// Transparent areas take the mean colour, so they add no detail.
    pub fn new(rgba: &[u8], size: (usize, usize), grid: (usize, usize), gamut: Gamut) -> Self {
        let cells = average(rgba, size, grid, gamut);
        let labs: Vec<[f64; 3]> = cells
            .iter()
            .map(|&[r, g, b, alpha]| {
                let light = if alpha > 0.0 {
                    [r, g, b].map(|v| v / alpha)
                } else {
                    [0.0; 3]
                };
                linear_rgb_to_oklab(light, gamut)
            })
            .collect();

        let mut mean = [0.0f64; 3];
        let mut coverage = 0.0;
        for (lab, cell) in labs.iter().zip(&cells) {
            for (sum, v) in mean.iter_mut().zip(lab) {
                *sum += cell[3] * v;
            }
            coverage += cell[3];
        }
        if coverage > 0.0 {
            mean = mean.map(|v| v / coverage);
        }

        let mut channels: Vec<Vec<f64>> = (0..3)
            .map(|c| {
                labs.iter()
                    .zip(&cells)
                    .map(|(lab, cell)| mean[c] * (1.0 - cell[3]) + cell[3] * lab[c])
                    .collect()
            })
            .collect();
        if rgba.chunks_exact(4).any(|px| px[3] < 255) {
            channels.push(cells.iter().map(|cell| cell[3]).collect());
        }
        Self {
            w: grid.0,
            h: grid.1,
            channels,
        }
    }
}
