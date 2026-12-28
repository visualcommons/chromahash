//! Render a hash into any RGB gamut, with the [`gamut_color`] and [`gamut_core`]
//! crates. Needs the `gamut` feature.
//!
//! **Unstable:** this module may change in any release. Its pixels are not part
//! of the format either. They can differ by one level between platforms and from
//! [`decode_to`](ChromaHash::decode_to), which is the same everywhere.
//!
//! ```
//! use chromahash::{ChromaHash, Gamut, gamut::RgbGamut};
//!
//! let hash = ChromaHash::encode(1, 1, &[200, 40, 40, 255], Gamut::DisplayP3);
//! let image = hash.decode_oklab().to_rgba16(RgbGamut::Bt2020)?;
//! assert_eq!(image.as_samples().len(), 32 * 32 * 4);
//! # Ok::<(), gamut_core::Error>(())
//! ```

use gamut_color::linalg::{mat_inv_3x3, matvec3};
use gamut_color::oklab::M2_INV;
use gamut_color::transfer::{pq_oetf, srgb_oetf};
use gamut_core::{Dimensions, Error, ImageBuf, Result, Rgba8, Rgba16};

pub use gamut_color::RgbGamut;

use crate::ChromaHash;

/// The brightness of white in BT.2020 output, in cd/m² (ITU-R BT.2408).
const WHITE_NITS: f64 = 203.0;

/// A decoded hash before it is converted to an output gamut.
#[derive(Debug, Clone, PartialEq)]
pub struct OklabImage {
    dims: Dimensions,
    pixels: Vec<[f64; 4]>,
}

impl ChromaHash {
    /// Decode at the natural size, without choosing an output gamut.
    pub fn decode_oklab(&self) -> OklabImage {
        self.decode_oklab_capped(u32::MAX, u32::MAX)
    }

    /// Decode at the natural size, no larger than `max_w` × `max_h`.
    ///
    /// # Panics
    ///
    /// If either limit is 0.
    pub fn decode_oklab_capped(&self, max_w: u32, max_h: u32) -> OklabImage {
        let (w, h, pixels) = crate::decode::decode_oklab(&self.hash, max_w, max_h);
        let dims = Dimensions::new(w, h).expect("a limit must be at least 1");
        OklabImage { dims, pixels }
    }
}

impl OklabImage {
    pub fn dimensions(&self) -> Dimensions {
        self.dims
    }

    /// The pixels in rows, each `[L, a, b, opacity]`. L and the opacity are in
    /// `0..=1`, and the opacity is not premultiplied.
    pub fn pixels(&self) -> &[[f64; 4]] {
        &self.pixels
    }

    /// Convert to 8 bits per channel. Banding can show in ProPhoto RGB and
    /// BT.2020, which spread 8 bits over far more colours than sRGB. Use
    /// [`to_rgba16`](Self::to_rgba16) for those.
    ///
    /// # Errors
    ///
    /// If this version does not know the gamut.
    pub fn to_rgba8(&self, gamut: RgbGamut) -> Result<ImageBuf<Rgba8>> {
        let samples = self.samples(gamut, |v| (v * 255.0).round() as u8)?;
        ImageBuf::new(samples, self.dims)
    }

    /// Convert to 16 bits per channel.
    ///
    /// # Errors
    ///
    /// If this version does not know the gamut.
    pub fn to_rgba16(&self, gamut: RgbGamut) -> Result<ImageBuf<Rgba16>> {
        let samples = self.samples(gamut, |v| (v * 65535.0).round() as u16)?;
        ImageBuf::new(samples, self.dims)
    }

    fn samples<S>(&self, gamut: RgbGamut, quantize: impl Fn(f64) -> S) -> Result<Vec<S>> {
        let curve = curve(gamut)?;
        let m1_inv = mat_inv_3x3(gamut.m1_matrix()).expect("every gamut has three primaries");
        let mut samples = Vec::with_capacity(self.pixels.len() * 4);
        for &[l, a, b, opacity] in &self.pixels {
            let lms = matvec3(&M2_INV, [l, a, b]).map(|v| v * v * v);
            let rgb = matvec3(&m1_inv, lms);
            samples.extend(rgb.map(|v| quantize(curve(v.clamp(0.0, 1.0)))));
            samples.push(quantize(opacity));
        }
        Ok(samples)
    }
}

/// The curve from linear light to the stored value. For BT.2020 that is PQ, and
/// for the others the inverse of the curve [`ChromaHash::encode`] reads them with.
fn curve(gamut: RgbGamut) -> Result<fn(f64) -> f64> {
    Ok(match gamut {
        RgbGamut::Srgb | RgbGamut::DisplayP3 => srgb_oetf,
        RgbGamut::AdobeRgb => |v| v.powf(1.0 / 2.2),
        RgbGamut::ProPhotoRgb => |v| v.powf(1.0 / 1.8),
        RgbGamut::Bt2020 => |v| pq_oetf(v * WHITE_NITS),
        _ => return Err(Error::unsupported("chromahash", "unknown RGB gamut")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_vectors::images::{alpha_ramp, vivid_ramp};
    use crate::{Gamut, MAX_TIER, OutputGamut};
    use gamut_color::oklab::linear_rgb_to_oklab;
    use gamut_color::transfer::{adobe_rgb_eotf, pq_eotf, prophoto_rgb_eotf, srgb_eotf};

    fn hashes(gamut: Gamut) -> impl Iterator<Item = ChromaHash> {
        (0..=MAX_TIER).flat_map(move |tier| {
            [vivid_ramp(64, 48), alpha_ramp(64, 48)]
                .map(|rgba| ChromaHash::encode_with_quality(64, 48, &rgba, gamut, tier))
        })
    }

    /// The largest difference is one level. The built-in path rounds linear light
    /// to 4096 steps first, and near black that can move a value further, so the
    /// bound there is checked in linear light.
    #[test]
    fn agrees_with_the_built_in_path() {
        for (output, gamut, source) in [
            (OutputGamut::Srgb, RgbGamut::Srgb, Gamut::Srgb),
            (
                OutputGamut::DisplayP3,
                RgbGamut::DisplayP3,
                Gamut::DisplayP3,
            ),
            (OutputGamut::AdobeRgb, RgbGamut::AdobeRgb, Gamut::AdobeRgb),
        ] {
            let eotf = if gamut == RgbGamut::AdobeRgb {
                adobe_rgb_eotf
            } else {
                srgb_eotf
            };
            for hash in hashes(source) {
                let (w, h, ours) = hash.decode_to(output);
                let image = hash.decode_oklab().to_rgba8(gamut).unwrap();
                assert_eq!((image.width(), image.height()), (w, h));
                for (&x, &y) in ours.iter().zip(image.as_samples()) {
                    let light = |v: u8| eotf(f64::from(v) / 255.0);
                    let near = (light(x) - light(y)).abs() < 1.0 / 4095.0;
                    assert!(x.abs_diff(y) <= 1 || near, "{gamut:?}: {x} and {y}");
                }
            }
        }
    }

    /// Reading the pixels back in their own gamut gives the colour that was
    /// decoded, wherever the gamut holds it.
    #[test]
    fn wide_gamuts_read_back_to_the_decoded_colour() {
        let pq: fn(f64) -> f64 = |v| pq_eotf(v) / WHITE_NITS;
        for (gamut, eotf) in [
            (RgbGamut::Bt2020, pq),
            (RgbGamut::ProPhotoRgb, prophoto_rgb_eotf),
        ] {
            let mut checked = 0;
            for hash in hashes(Gamut::DisplayP3) {
                let image = hash.decode_oklab();
                let rgba = image.to_rgba16(gamut).unwrap();
                for (want, px) in image.pixels().iter().zip(rgba.as_samples().chunks(4)) {
                    let rgb = [px[0], px[1], px[2]].map(|v| eotf(f64::from(v) / 65535.0));
                    assert_eq!(px[3], (want[3] * 65535.0).round() as u16);
                    // Clipped channels do not read back.
                    if rgb.iter().any(|&v| v < 0.001 || v > 0.999) {
                        continue;
                    }
                    let got = linear_rgb_to_oklab(rgb, gamut);
                    for i in 0..3 {
                        let error = (got[i] - want[i]).abs();
                        assert!(error < 1e-3, "{gamut:?}: {got:?} is not {want:?}");
                    }
                    checked += 1;
                }
            }
            assert!(checked > 1000, "{gamut:?}: only {checked} pixels in gamut");
        }
    }

    #[test]
    fn white_in_bt2020_is_203_nits() {
        let hash = ChromaHash::encode(1, 1, &[255; 4], Gamut::Srgb);
        let image = hash.decode_oklab_capped(1, 1);
        assert_eq!(image.dimensions(), Dimensions::new(1, 1).unwrap());
        let rgba = image.to_rgba16(RgbGamut::Bt2020).unwrap();
        let nits = pq_eotf(f64::from(rgba.as_samples()[0]) / 65535.0);
        assert!((nits - 203.0).abs() < 1.0, "white is {nits} cd/m²");
    }

    #[test]
    #[should_panic(expected = "a limit must be at least 1")]
    fn a_zero_width_limit_panics() {
        ChromaHash::encode(1, 1, &[255; 4], Gamut::Srgb).decode_oklab_capped(0, 1);
    }

    #[test]
    #[should_panic(expected = "a limit must be at least 1")]
    fn a_zero_height_limit_panics() {
        ChromaHash::encode(1, 1, &[255; 4], Gamut::Srgb).decode_oklab_capped(1, 0);
    }
}
