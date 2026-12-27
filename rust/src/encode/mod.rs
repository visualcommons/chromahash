//! Image to hash (spec §10).

mod dc;
mod pixels;
mod quantize;
#[cfg(test)]
mod tests;

use crate::aspect::encode_aspect;
use crate::constants::{
    A_SCALE_BITS, ALPHA_DC_BITS, ALPHA_SCALE_BITS, AcLayout, B_SCALE_BITS, Gamut, L_SCALE_BITS,
    MAX_ALPHA_SCALE, MAX_C_SCALE, MAX_L_SCALE, MAX_TIER, MU_C, MU_L, ac_layout, body_len_bytes,
    is_valid_tier,
};
use crate::dct::{CosTable, Spectrum, forward};
use crate::header::{Header, unit_code};
use crate::mulaw::MuLaw;
use crate::select::SelectionOrder;
use crate::timing::stage;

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

    let planes = pixels::composite(rgba, gamut);
    let has_alpha = planes.alpha.is_some();
    let aspect = encode_aspect(w, h);
    let layout = ac_layout(has_alpha, tier);
    let size = (w as usize, h as usize);

    let AcLayout { l, c, alpha } = layout;
    let need = l.count.max(c.count).max(alpha.count);
    let order = SelectionOrder::new(aspect, tier, need);
    stage!("selection");
    let (cos_x, cos_y) = CosTable::pair(size.0, size.1, order.take(need));
    stage!("cos_tables");
    let transform = |plane: &[f64], count: usize| -> Spectrum {
        forward(plane, size, order.take(count), (&cos_x, &cos_y))
    };
    let l_spec = transform(&planes.l, l.count);
    let a_spec = transform(&planes.a, c.count);
    let b_spec = transform(&planes.b, c.count);
    let alpha_spec = planes.alpha.as_ref().map(|p| transform(p, alpha.count));
    stage!("dct_forward");

    let dc = dc::choose([l_spec.dc, a_spec.dc, b_spec.dc]);
    stage!("dc_search");

    let l_law = MuLaw::new(l.bits, MU_L);
    let c_law = MuLaw::new(c.bits, MU_C);
    let (l_scale, l_codes) = quantize::fit_scale(&l_spec, &l_law, L_SCALE_BITS, MAX_L_SCALE);
    let (a_scale, a_codes) = quantize::fit_scale(&a_spec, &c_law, A_SCALE_BITS, MAX_C_SCALE);
    let (b_scale, b_codes) = quantize::fit_scale(&b_spec, &c_law, B_SCALE_BITS, MAX_C_SCALE);
    stage!("ac_quantize");

    let mut hash = vec![0u8; body_len_bytes(has_alpha, tier)];
    let mut out = Header {
        tier,
        has_alpha,
        aspect,
        dc,
        scale: [l_scale, a_scale, b_scale],
    }
    .write(&mut hash);
    if let Some(spec) = &alpha_spec {
        out.put(ALPHA_DC_BITS, unit_code(spec.dc, ALPHA_DC_BITS));
        out.put(
            ALPHA_SCALE_BITS,
            unit_code(spec.scale / MAX_ALPHA_SCALE, ALPHA_SCALE_BITS),
        );
    }
    for (bits, codes) in [(l.bits, l_codes), (c.bits, a_codes), (c.bits, b_codes)] {
        for code in codes {
            out.put(bits, code);
        }
    }
    if let Some(spec) = &alpha_spec {
        let law = MuLaw::new(alpha.bits, MU_L);
        for code in quantize::by_peak(spec, &law) {
            out.put(alpha.bits, code);
        }
    }
    let written = out.position().div_ceil(8);
    debug_assert_eq!(hash.len(), written);
    stage!("pack");
    hash.into_boxed_slice()
}
