//! Source pixels to OKLAB planes, with transparency filled in (spec §10).

use std::sync::OnceLock;

use crate::constants::Gamut;
use crate::timing::stage;
use crate::transfer::{adobe_rgb_eotf, bt2020_pq_eotf, prophoto_rgb_eotf, srgb_eotf};

/// Pixels converted at a time: small enough to stay in cache, and a multiple of
/// every SIMD width.
const TILE: usize = 1024;

/// An image as separate planes. Transparent pixels hold the mean colour, so
/// they add no detail of their own.
pub struct Planes {
    pub l: Vec<f64>,
    pub a: Vec<f64>,
    pub b: Vec<f64>,
    /// `None` when every pixel is opaque.
    pub alpha: Option<Vec<f64>>,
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

fn opacity(px: &[u8]) -> f64 {
    px[3] as f64 / 255.0
}

pub fn composite(rgba: &[u8], gamut: Gamut) -> Planes {
    let linear = linear_table(gamut);
    stage!("eotf_lut");

    // The sums run in pixel order, so they round the same way everywhere.
    let pixels = rgba.len() / 4;
    let mut lab = vec![[0.0f64; 3]; pixels];
    let mut mean = [0.0f64; 3];
    let mut coverage = 0.0;
    let mut tile = [[0.0f64; TILE]; 3];
    for (src, out) in rgba.chunks(TILE * 4).zip(lab.chunks_mut(TILE)) {
        let n = out.len();
        let [r, g, b] = &mut tile;
        for (i, px) in src.chunks_exact(4).enumerate() {
            r[i] = linear[px[0] as usize];
            g[i] = linear[px[1] as usize];
            b[i] = linear[px[2] as usize];
        }
        stage!("linearize");
        crate::simd::oklab_forward_batch(&r[..n], &g[..n], &b[..n], gamut, out);
        stage!("oklab_forward");
        for (px, lab) in src.chunks_exact(4).zip(out.iter()) {
            let alpha = opacity(px);
            for (sum, v) in mean.iter_mut().zip(lab) {
                *sum += alpha * v;
            }
            coverage += alpha;
        }
        stage!("alpha_average");
    }
    if coverage > 0.0 {
        for sum in &mut mean {
            *sum /= coverage;
        }
    }

    let plane = |c: usize| -> Vec<f64> {
        rgba.chunks_exact(4)
            .zip(&lab)
            .map(|(px, lab)| {
                let alpha = opacity(px);
                mean[c] * (1.0 - alpha) + alpha * lab[c]
            })
            .collect()
    };
    let has_alpha = coverage < pixels as f64;
    let planes = Planes {
        l: plane(0),
        a: plane(1),
        b: plane(2),
        alpha: has_alpha.then(|| rgba.chunks_exact(4).map(opacity).collect()),
    };
    stage!("composite");
    planes
}
