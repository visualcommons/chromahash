//! Hash to image (spec §11). Every function takes a hash
//! [`crate::ChromaHash::from_bytes`] accepted.

mod gamma;
#[cfg(test)]
mod tests;

use crate::aspect::decode_output_size;
use crate::bits::BitReader;
use crate::color::oklab_to_linear_output;
use crate::constants::{
    ALPHA_DC_BITS, ALPHA_SCALE_BITS, AcField, MAX_ALPHA_SCALE, MU_C, MU_L, OutputGamut, ac_layout,
};
use crate::dct::{CosTable, inverse_at};
use crate::header::{Header, scale_value, unit_value};
use crate::math_utils::{clamp01, round_half_away_from_zero};
use crate::mulaw::MuLaw;
use crate::select::SelectionOrder;
use gamma::GammaTable;

/// One channel of a hash: its mean, and an amplitude per frequency.
struct Channel {
    dc: f64,
    ac: Vec<f64>,
    coeffs: Vec<(usize, usize)>,
}

impl Channel {
    fn read(
        rest: &mut BitReader,
        field: &AcField,
        mu: f64,
        (dc, scale): (f64, f64),
        order: &SelectionOrder,
    ) -> Self {
        let law = MuLaw::new(field.bits, mu);
        Self {
            dc,
            ac: (0..field.count)
                .map(|_| law.dequantize(rest.take(field.bits)) * scale)
                .collect(),
            coeffs: order.take(field.count).to_vec(),
        }
    }

    /// Drop the frequencies a `w` × `h` raster cannot represent, so a smaller
    /// render is a softer picture and not an aliased one.
    fn limit_to(&mut self, w: usize, h: usize) {
        let fits = |&(cx, cy): &(usize, usize)| cx < w && cy < h;
        let mut keep = self.coeffs.iter().map(fits);
        self.ac.retain(|_| keep.next().unwrap_or(false));
        self.coeffs.retain(fits);
    }

    #[inline]
    fn at(&self, pixel: (usize, usize), cos: (&CosTable, &CosTable)) -> f64 {
        inverse_at(self.dc, &self.ac, &self.coeffs, pixel, cos)
    }
}

/// Call `emit` with the OKLAB colour and the opacity of each pixel, in rows.
fn render(hash: &[u8], w: usize, h: usize, mut emit: impl FnMut([f64; 3], f64)) {
    let (header, mut rest) = Header::read(hash);
    let [l_dc, a_dc, b_dc] = header.mean_oklab();
    let [l_scale, a_scale, b_scale] = header.scales();

    let layout = ac_layout(header.has_alpha, header.tier);
    let need = layout.l.count.max(layout.c.count).max(layout.alpha.count);
    let order = SelectionOrder::new(header.aspect, header.tier, need);

    let alpha_head = header.has_alpha.then(|| {
        let dc = unit_value(rest.take(ALPHA_DC_BITS), ALPHA_DC_BITS);
        let scale = rest.take(ALPHA_SCALE_BITS);
        (dc, scale_value(scale, ALPHA_SCALE_BITS, MAX_ALPHA_SCALE))
    });
    let mut l = Channel::read(&mut rest, &layout.l, MU_L, (l_dc, l_scale), &order);
    let mut a = Channel::read(&mut rest, &layout.c, MU_C, (a_dc, a_scale), &order);
    let mut b = Channel::read(&mut rest, &layout.c, MU_C, (b_dc, b_scale), &order);
    let mut alpha =
        alpha_head.map(|head| Channel::read(&mut rest, &layout.alpha, MU_L, head, &order));

    for channel in [&mut l, &mut a, &mut b].into_iter().chain(&mut alpha) {
        channel.limit_to(w, h);
    }
    let (cos_x, cos_y) = CosTable::pair(w, h, order.take(need));
    let cos = (&cos_x, &cos_y);

    for y in 0..h {
        for x in 0..w {
            let at = (x, y);
            // Lightness can ring past black or white.
            let lab = [clamp01(l.at(at, cos)), a.at(at, cos), b.at(at, cos)];
            emit(lab, alpha.as_ref().map_or(1.0, |c| clamp01(c.at(at, cos))));
        }
    }
}

/// The natural size, no larger than `max_w` × `max_h`.
fn output_size(hash: &[u8], max_w: u32, max_h: u32) -> (u32, u32) {
    let (header, _) = Header::read(hash);
    let (w, h) = decode_output_size(header.aspect, header.tier);
    (w.min(max_w), h.min(max_h))
}

/// Decode to OKLAB and opacity, before any choice of output gamut.
#[cfg(feature = "gamut")]
pub fn decode_oklab(hash: &[u8], max_w: u32, max_h: u32) -> (u32, u32, Vec<[f64; 4]>) {
    let (w, h) = output_size(hash, max_w, max_h);
    let mut pixels = Vec::with_capacity(w as usize * h as usize);
    render(hash, w as usize, h as usize, |[l, a, b], opacity| {
        pixels.push([l, a, b, opacity]);
    });
    (w, h, pixels)
}

/// Decode at the natural size, no larger than `max_w` × `max_h`, into sRGB,
/// Display P3 or Adobe RGB.
pub fn decode(hash: &[u8], max_w: u32, max_h: u32, output: OutputGamut) -> (u32, u32, Vec<u8>) {
    let (w, h) = output_size(hash, max_w, max_h);
    let gamma = GammaTable::shared(output);
    let mut rgba = Vec::with_capacity(w as usize * h as usize * 4);
    render(hash, w as usize, h as usize, |lab, opacity| {
        // Chroma outside the output gamut is clipped per channel.
        let rgb = oklab_to_linear_output(lab, output);
        rgba.extend(rgb.map(|v| gamma.encode(clamp01(v))));
        rgba.push(round_half_away_from_zero(255.0 * opacity) as u8);
    });
    (w, h, rgba)
}

/// The mean colour as sRGB and opacity, without a render.
pub fn average_color(hash: &[u8]) -> [u8; 4] {
    let (header, mut rest) = Header::read(hash);
    let [l, a, b] = header.mean_oklab();
    let gamma = GammaTable::shared(OutputGamut::Srgb);
    let [r, g, b] = oklab_to_linear_output([clamp01(l), a, b], OutputGamut::Srgb)
        .map(|v| gamma.encode(clamp01(v)));
    let opacity = if header.has_alpha {
        unit_value(rest.take(ALPHA_DC_BITS), ALPHA_DC_BITS)
    } else {
        1.0
    };
    [r, g, b, round_half_away_from_zero(255.0 * opacity) as u8]
}
