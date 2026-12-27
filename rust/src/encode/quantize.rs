//! Coefficients to codes (spec §7.2, §7.3).

use crate::header::scale_value;
use crate::mulaw::MuLaw;

/// A channel whose coefficients are all smaller than this is flat. It is
/// rounding noise, which differs between platforms once scaled up.
const NOISE: f64 = 1e-10;

/// A channel's codes, and the coefficients a decoder reads from them.
pub struct Coded {
    pub scale: u32,
    pub codes: Vec<u32>,
    pub ac: Vec<f64>,
}

/// The scale and codes that lose the least. A tie keeps the lower scale.
pub fn fit(ac: &[f64], law: &MuLaw, bits: u32, max: f64) -> Coded {
    if ac.iter().all(|v| v.abs() < NOISE) {
        return Coded {
            scale: 0,
            codes: vec![law.zero(); ac.len()],
            ac: vec![0.0; ac.len()],
        };
    }
    let mut best = 1;
    let mut best_error = f64::INFINITY;
    for code in 1..1u32 << bits {
        let scale = scale_value(code, bits, max);
        let mut error = 0.0;
        for &v in ac {
            let d = law.dequantize(law.nearest(v, scale)) * scale - v;
            error += d * d;
        }
        if error < best_error {
            best_error = error;
            best = code;
        }
    }
    let scale = scale_value(best, bits, max);
    let codes: Vec<u32> = ac.iter().map(|&v| law.nearest(v, scale)).collect();
    let ac = codes
        .iter()
        .map(|&code| law.dequantize(code) * scale)
        .collect();
    Coded {
        scale: best,
        codes,
        ac,
    }
}
