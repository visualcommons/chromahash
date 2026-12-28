//! Image to hash (spec §10).

mod dc;
mod grid;
mod limits;
mod quantize;
#[cfg(test)]
mod tests;

use crate::aspect::{decode_output_size, encode_aspect};
use crate::constants::{
    A_SCALE_BITS, ALPHA_DC_BITS, ALPHA_SCALE_BITS, AcField, B_SCALE_BITS, CORRECTIONS,
    FALSE_DETAIL_WEIGHT, Gamut, L_SCALE_BITS, MAX_ALPHA_SCALE, MAX_C_SCALE, MAX_L_SCALE, MAX_TIER,
    MU_C, MU_L, TAPER, ac_layout, body_len_bytes, is_valid_tier,
};
use crate::dct::Transform;
use crate::header::{Header, dc_values, unit_code, unit_value};
use crate::math_utils::portable_exp;
use crate::mulaw::MuLaw;
use crate::select::SelectionOrder;
use grid::Grid;
use limits::{Limits, seen};
use quantize::{Coded, fit};

/// The channel after L, a and b.
const OPACITY: usize = 3;

/// How one channel is stored.
struct Field {
    count: usize,
    bits: u32,
    law: MuLaw,
    scale_bits: u32,
    max_scale: f64,
}

/// Fade a channel's finest detail, which is what looks false first (spec
/// §10.4). `strength` applies in full at the channel's last frequency.
fn fade(ac: &mut [f64], order: &[(usize, usize)], (w, h): (u32, u32), strength: f64) {
    let squared = |(cx, cy): (usize, usize)| {
        let (s, t) = (cx * h as usize, cy * w as usize);
        (s * s + t * t) as f64
    };
    let last = squared(order[ac.len() - 1]);
    for (v, &at) in ac.iter_mut().zip(order) {
        *v *= portable_exp(-(strength * squared(at) / last));
    }
}

/// The attempt that shows the picture best (spec §10.4).
///
/// Each attempt is decoded the way a viewer would see it. Wherever it shows a
/// colour that is nowhere near in the picture, what would remove that colour is
/// added to the next attempt's coefficients.
///
/// Opacity is not faded, and all of its error is added. It ends hard at 0
/// and 1, so overshooting costs nothing and gives a sharper outline.
fn search(
    grid: &Grid,
    dct: &Transform,
    fields: &[Field],
    dc: &[f64],
    mut wanted: Vec<Vec<f64>>,
) -> Vec<Coded> {
    let target = seen(grid.channels.clone());
    let limits = Limits::new(&target, grid);

    let mut attempts = Vec::with_capacity(CORRECTIONS + 1);
    for _ in 0..=CORRECTIONS {
        let coded: Vec<Coded> = wanted
            .iter()
            .zip(fields)
            .map(|(ac, f)| fit(ac, &f.law, f.scale_bits, f.max_scale))
            .collect();
        let decoded = coded.iter().zip(dc);
        let shown = seen(decoded.map(|(c, &dc)| dct.inverse(dc, &c.ac)).collect());

        let mut corrections = vec![Vec::with_capacity(target[0].len()); fields.len()];
        let mut error = 0.0;
        let mut false_detail = 0.0;
        for i in 0..target[0].len() {
            let beyond = limits.correction(i, &shown);
            for (c, plane) in corrections.iter_mut().enumerate() {
                let off = target[c][i] - shown[c][i];
                error += off * off;
                false_detail += beyond[c] * beyond[c];
                plane.push(if c == OPACITY {
                    beyond[c] + off
                } else {
                    beyond[c]
                });
            }
        }
        attempts.push((error + FALSE_DETAIL_WEIGHT * false_detail, coded));
        for (ac, plane) in wanted.iter_mut().zip(&corrections) {
            let (_, by) = dct.forward(plane, ac.len());
            for (v, by) in ac.iter_mut().zip(by) {
                *v += by;
            }
        }
    }
    // `min_by` keeps the first of equals.
    let best = attempts.into_iter().min_by(|a, b| a.0.total_cmp(&b.0));
    best.expect("there is at least one attempt").1
}

/// Encode an image at a quality tier.
///
/// # Panics
///
/// If a dimension is 0, `rgba` is not `w * h * 4` bytes, or `tier` is not a
/// code this format defines.
pub fn encode(w: u32, h: u32, rgba: &[u8], gamut: Gamut, tier: u8) -> Box<[u8]> {
    assert!(w >= 1, "width must be >= 1");
    assert!(h >= 1, "height must be >= 1");
    assert!(
        rgba.len() == w as usize * h as usize * 4,
        "rgba length mismatch"
    );
    assert!(
        is_valid_tier(tier),
        "tier must be a valid code 0..={MAX_TIER}"
    );

    let aspect = encode_aspect(w, h);
    let (natural_w, natural_h) = decode_output_size(aspect, tier);
    let size = (w as usize, h as usize);
    let cells = (w.min(natural_w) as usize, h.min(natural_h) as usize);
    let grid = Grid::new(rgba, size, cells, gamut);
    let has_alpha = grid.channels.len() == 4;

    let layout = ac_layout(has_alpha, tier);
    let field = |ac: &AcField, mu, scale_bits, max_scale| Field {
        count: ac.count,
        bits: ac.bits,
        law: MuLaw::new(ac.bits, mu),
        scale_bits,
        max_scale,
    };
    let mut fields = vec![
        field(&layout.l, MU_L, L_SCALE_BITS, MAX_L_SCALE),
        field(&layout.c, MU_C, A_SCALE_BITS, MAX_C_SCALE),
        field(&layout.c, MU_C, B_SCALE_BITS, MAX_C_SCALE),
    ];
    if has_alpha {
        fields.push(field(
            &layout.alpha,
            MU_L,
            ALPHA_SCALE_BITS,
            MAX_ALPHA_SCALE,
        ));
    }

    let need = fields.iter().map(|f| f.count).max().unwrap_or(0);
    let order = SelectionOrder::new(aspect, tier, need);
    let dct = Transform::new(grid.w, grid.h, order.take(need));
    let (means, mut wanted): (Vec<f64>, Vec<Vec<f64>>) = grid
        .channels
        .iter()
        .zip(&fields)
        .map(|(plane, f)| dct.forward(plane, f.count))
        .unzip();
    for ac in &mut wanted[..OPACITY] {
        let kept = order.take(ac.len());
        fade(ac, kept, (natural_w, natural_h), TAPER[tier as usize]);
    }

    let dc = dc::choose([means[0], means[1], means[2]]);
    let mut dc_seen = dc_values(dc).to_vec();
    let opacity = means.get(3).map(|&v| unit_code(v, ALPHA_DC_BITS));
    dc_seen.extend(opacity.map(|code| unit_value(code, ALPHA_DC_BITS)));
    let coded = search(&grid, &dct, &fields, &dc_seen, wanted);

    let mut hash = vec![0u8; body_len_bytes(has_alpha, tier)];
    let mut out = Header {
        tier,
        has_alpha,
        aspect,
        dc,
        scale: [coded[0].scale, coded[1].scale, coded[2].scale],
    }
    .write(&mut hash);
    if let Some(code) = opacity {
        out.put(ALPHA_DC_BITS, code);
        out.put(ALPHA_SCALE_BITS, coded[3].scale);
    }
    for (channel, field) in coded.iter().zip(&fields) {
        for &code in &channel.codes {
            out.put(field.bits, code);
        }
    }
    let written = out.position().div_ceil(8);
    debug_assert_eq!(hash.len(), written);
    hash.into_boxed_slice()
}
