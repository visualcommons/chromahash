//! Which frequencies a hash carries, and in what order (spec §6).

#[cfg(test)]
mod tests;

use crate::aspect::decode_output_size;
use crate::constants::{SEL_ANISO_Q12, SEL_HV_Q12};

/// Fixed-point shift for the selection weight (spec §6.2). `aniso` and `hv`
/// ride as Q12 integers and the direction term is evaluated in Q12; the weight
/// itself lands in Q16.
pub const SEL_Q: u32 = 12;
/// `1 << SEL_Q` — Q12 unity.
pub const SEL_ONE: i64 = 1 << SEL_Q;

/// The integer sort key of one candidate frequency. Per spec §6.2 (v1).
///
/// The order is `priority · (1 + aniso·sin²2θ) · (1 + hv·cos2θ)` — human contrast
/// sensitivity is lower on the diagonals, so the budget buys axis-aligned detail
/// first. Writing `s = (cx·H)²`, `t = (cy·W)²`, `p = s + t` and `d = s − t`, the
/// identities `cos2θ = d/p` and `sin²2θ = 1 − (d/p)²` collapse both factors into
/// polynomials in the single ratio `d/p`, which is what makes an exact integer
/// form possible at all:
///
/// ```text
///   X = trunc(d · 2^12 / p)                 ∈ [−2^12, 2^12]   (Q12)
///   U = (2^12 + A)·2^12 − ((A·X²) >> 12)    ≥ 2^24            (Q24)
///   V = 2^24 + H·X                          > 0               (Q24)
///   W = (U·V) >> 32                                           (Q16)
///   key = p · W
/// ```
///
/// `A`/`H` are `aniso`/`hv` in Q12; `>>` is an arithmetic (floor) shift and `/`
/// truncates toward zero. With `A = H = 0` the key is exactly `p << 16`, so the
/// unweighted order of v0.6 is this order with the weights zeroed, coefficient
/// for coefficient. Every intermediate stays under 2^51 for the parameter ranges
/// the format allows (`aniso ∈ [0, 8]`, `|hv| < 1`) at every tier, so an
/// implementation with exact 53-bit integers — a JavaScript `number` — computes
/// it without a bignum, and the order is bit-exact across languages.
#[inline]
pub fn selection_key(px: u64, py: u64, a_q12: i64, h_q12: i64) -> u64 {
    let s = (px * px) as i64;
    let t = (py * py) as i64;
    let p = s + t;
    if a_q12 == 0 && h_q12 == 0 {
        return (p as u64) << 16;
    }
    let x = (s - t) * SEL_ONE / p;
    let u = (SEL_ONE + a_q12) * SEL_ONE - ((a_q12 * x * x) >> SEL_Q);
    let v = SEL_ONE * SEL_ONE + h_q12 * x;
    (p as u64) * ((u * v) >> 32) as u64
}

/// The frequencies of one (aspect byte, tier) in transmission order.
///
/// Candidates are every `(cx, cy)` of the natural render except DC, so a
/// frequency that render cannot represent is never chosen. Ties break by
/// `(cx, cy)`. Every channel takes a prefix of this one list.
pub struct SelectionOrder {
    coeffs: Vec<(usize, usize)>,
}

impl SelectionOrder {
    /// The first `need` frequencies under the format's weights.
    pub fn new(aspect_byte: u8, tier: u8, need: usize) -> Self {
        Self::weighted(aspect_byte, tier, SEL_ANISO_Q12, SEL_HV_Q12, need)
    }

    /// The first `need` frequencies under the given Q12 weights.
    ///
    /// Only that prefix is sorted. The key `(key, cx, cy)` is a total order, so
    /// the prefix is the same as a full sort would give.
    pub(crate) fn weighted(aspect_byte: u8, tier: u8, aniso: i64, hv: i64, need: usize) -> Self {
        let (w, h) = decode_output_size(aspect_byte, tier);
        let (w, h) = (w as usize, h as usize);
        let mut entries: Vec<(u64, usize, usize)> = Vec::with_capacity(w * h - 1);
        for cy in 0..h {
            for cx in 0..w {
                if (cx, cy) != (0, 0) {
                    let key = selection_key((cx * h) as u64, (cy * w) as u64, aniso, hv);
                    entries.push((key, cx, cy));
                }
            }
        }
        if need < entries.len() {
            entries.select_nth_unstable(need);
            entries.truncate(need);
        }
        entries.sort_unstable();
        let coeffs = entries.into_iter().map(|(_, cx, cy)| (cx, cy)).collect();
        Self { coeffs }
    }

    /// The first `count` frequencies.
    ///
    /// # Panics
    ///
    /// If `count` is more than were asked for. Every tier's counts are below
    /// the smallest grid it can have, so a valid hash never asks for too many.
    pub fn take(&self, count: usize) -> &[(usize, usize)] {
        &self.coeffs[..count]
    }
}
