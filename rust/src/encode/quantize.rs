//! AC coefficients to codes (spec §10).

use crate::dct::Spectrum;
use crate::header::scale_value;
use crate::mulaw::MuLaw;

/// The code whose value, times `scale`, is nearest to `value`. The µ-law grid
/// is uneven, so the nearest code on the companded scale can be one off; the
/// two codes on either side are tried as well. A tie keeps the companded code.
pub(super) fn nearest(law: &MuLaw, value: f64, scale: f64) -> u32 {
    let start = law.quantize(value / scale);
    let mut best = start;
    let mut best_error = f64::INFINITY;
    for d in [0i64, -1, 1, -2, 2] {
        let code = (start as i64 + d).clamp(0, law.max_code() as i64) as u32;
        let error = (law.dequantize(code) * scale - value).abs();
        if error < best_error {
            best_error = error;
            best = code;
        }
    }
    best
}

fn squared_error(ac: &[f64], law: &MuLaw, scale: f64) -> f64 {
    ac.iter()
        .map(|&v| law.dequantize(nearest(law, v, scale)) * scale - v)
        .map(|d| d * d)
        .sum()
}

/// The scale code that loses the least, and the AC codes under it.
pub fn fit_scale(spec: &Spectrum, law: &MuLaw, bits: u32, max: f64) -> (u32, Vec<u32>) {
    if spec.scale == 0.0 {
        return (0, vec![law.quantize(0.0); spec.ac.len()]);
    }
    let mut best = 1;
    let mut best_error = f64::INFINITY;
    for code in 1..1u32 << bits {
        let error = squared_error(&spec.ac, law, scale_value(code, bits, max));
        if error < best_error {
            best_error = error;
            best = code;
        }
    }
    let scale = scale_value(best, bits, max);
    let codes = spec.ac.iter().map(|&v| nearest(law, v, scale)).collect();
    (best, codes)
}

/// Codes relative to the channel's own peak: how alpha is coded.
pub fn by_peak(spec: &Spectrum, law: &MuLaw) -> Vec<u32> {
    let relative = |v: f64| {
        if spec.scale == 0.0 {
            0.0
        } else {
            v / spec.scale
        }
    };
    spec.ac.iter().map(|&v| law.quantize(relative(v))).collect()
}
