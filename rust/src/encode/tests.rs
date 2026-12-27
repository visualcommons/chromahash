use super::*;
use crate::constants::DEFAULT_TIER;
use crate::header::scale_value;

fn solid(w: u32, h: u32, r: u8, g: u8, b: u8, a: u8) -> Vec<u8> {
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for px in rgba.chunks_exact_mut(4) {
        px.copy_from_slice(&[r, g, b, a]);
    }
    rgba
}

fn encode_default(w: u32, h: u32, rgba: &[u8], gamut: Gamut) -> Box<[u8]> {
    encode(w, h, rgba, gamut, DEFAULT_TIER)
}

#[test]
fn cached_eotf_lut_is_the_built_one_for_every_gamut() {
    // Four cached tables serve five gamuts, which holds only because sRGB
    // and Display P3 share the transfer curve `build_linear_table` picks. Two
    // rounds, so a gamut routed to another curve's slot meets that
    // curve's table whichever of them filled it first.
    let gamuts = [
        Gamut::Srgb,
        Gamut::DisplayP3,
        Gamut::AdobeRgb,
        Gamut::Bt2020,
        Gamut::ProPhotoRgb,
    ];
    for _ in 0..2 {
        for g in gamuts {
            let (cached, built) = (pixels::linear_table(g), pixels::build_linear_table(g));
            for (i, (c, b)) in cached.iter().zip(built.iter()).enumerate() {
                assert_eq!(c.to_bits(), b.to_bits(), "{g:?} entry {i}");
            }
            // A second call returns the same table, not a rebuilt one.
            assert!(std::ptr::eq(
                pixels::linear_table(g),
                pixels::linear_table(g)
            ));
        }
    }
}

#[test]
#[should_panic(expected = "width must be >= 1")]
fn encode_rejects_zero_width() {
    crate::ChromaHash::encode(0, 4, &[], Gamut::Srgb);
}

#[test]
#[should_panic(expected = "height must be >= 1")]
fn encode_rejects_zero_height() {
    crate::ChromaHash::encode(4, 0, &[], Gamut::Srgb);
}

#[test]
#[should_panic(expected = "rgba length mismatch")]
fn encode_rejects_a_buffer_of_the_wrong_length() {
    crate::ChromaHash::encode(4, 4, &[0; 63], Gamut::Srgb);
}

#[test]
#[should_panic(expected = "tier must be a valid code")]
fn encode_rejects_a_reserved_tier() {
    let rgba = solid(4, 4, 128, 64, 32, 255);
    crate::ChromaHash::encode_with_quality(4, 4, &rgba, Gamut::Srgb, MAX_TIER + 1);
}

/// The decoder clips colours outside its gamut, so a neighbour of the rounded
/// codes can decode closer to the true mean. Near black at the greenest
/// chroma, the best luma code is one above or one below the rounded 30.
#[test]
fn dc_search_reaches_both_luma_neighbours() {
    let l = 14.0 / 60.0;
    assert_eq!(crate::header::unit_code(l, 7), 30);
    let b_up = (5.0 / 60.0 - 0.5) * 2.0 * 0.33;
    let b_down = (8.0 / 60.0 - 0.5) * 2.0 * 0.33;
    assert_eq!(dc::choose([l, -0.35, b_up]), [31, 1, 13]);
    assert_eq!(dc::choose([l, -0.35, b_down]), [29, 2, 17]);
}

/// A code past its field's top would lose its high bit when written.
#[test]
fn dc_codes_fit_their_fields() {
    let mut top = 0;
    for i in 0..21usize.pow(3) {
        let at = |n: usize| n as f64 / 20.0;
        let (l, a, b) = (at(i % 21), at(i / 21 % 21), at(i / 441));
        let codes = dc::choose([l, (a - 0.5) * 0.7, (b - 0.5) * 0.66]);
        assert!(codes.iter().all(|&c| c <= 127), "{codes:?}");
        assert!(
            codes[1] >= 1 && codes[2] >= 1,
            "chroma code 0 is never written"
        );
        top += codes.iter().filter(|&&c| c == 127).count();
    }
    assert!(top > 0, "premise: some colour reaches the top code");
}

#[test]
fn encode_golden_solids() {
    // Saturated gamut corners exercise the decode-aware DC code search; the
    // neutral/extreme tones pin the DC and scale quantizers and the header
    // packing. (spec/test-vectors/integration-encode.json)
    #[rustfmt::skip]
    let cases: &[(u8, u8, u8, Gamut, [u8; 32])] = &[
        (128, 128, 128, Gamut::Srgb,
            [8, 128, 76, 32, 16, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (255, 0, 0, Gamut::Srgb,
            [8, 128, 208, 116, 22, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (0, 255, 0, Gamut::Srgb,
            [8, 128, 238, 202, 24, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (0, 0, 255, Gamut::Srgb,
            [8, 128, 57, 29, 1, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (255, 255, 255, Gamut::Srgb,
            [8, 128, 127, 32, 16, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (0, 0, 0, Gamut::Srgb,
            [8, 128, 0, 32, 16, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        // Wide-gamut solids: the same pixels map through a different M1
        // matrix (and EOTF for ProPhoto) → distinct OKLAB and DC codes.
        (200, 100, 50, Gamut::DisplayP3,
            [8, 128, 79, 171, 21, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (220, 50, 30, Gamut::ProPhotoRgb,
            [8, 128, 85, 62, 22, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        // Adobe RGB (γ = 2.2 EOTF) and BT.2020 (PQ→Reinhard EOTF) are the two
        // source-gamut transfer arms no other golden vector exercises.
        (200, 100, 50, Gamut::AdobeRgb,
            [8, 128, 211, 171, 21, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (200, 100, 50, Gamut::Bt2020,
            [8, 128, 89, 52, 23, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
    ];
    for &(r, g, b, gamut, expected) in cases {
        let rgba = solid(4, 4, r, g, b, 255);
        assert_eq!(
            encode_default(4, 4, &rgba, gamut).as_ref(),
            &expected,
            "solid ({r},{g},{b}) {gamut:?}"
        );
    }

    // 1×1 solid (aspect-byte extreme, single-pixel DCT).
    #[rustfmt::skip]
    let one = [8, 128, 78, 233, 20, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109];
    assert_eq!(
        encode_default(1, 1, &solid(1, 1, 200, 100, 50, 255), Gamut::Srgb).as_ref(),
        &one
    );
}

#[test]
fn encode_golden_gradients() {
    // Non-constant channels drive every AC slot: pins the per-tier write
    // order, the scale factors, and the µ-law quantizer. Inputs and hashes
    // are the gradient_8x4 / gradient_4x8 spec vectors verbatim.
    let g8x4: [u8; 128] = [
        0, 0, 255, 255, 36, 0, 255, 255, 72, 0, 255, 255, 109, 0, 255, 255, 145, 0, 255, 255, 182,
        0, 255, 255, 218, 0, 255, 255, 255, 0, 255, 255, 0, 85, 170, 255, 36, 72, 170, 255, 72, 60,
        170, 255, 109, 48, 170, 255, 145, 36, 170, 255, 182, 24, 170, 255, 218, 12, 170, 255, 255,
        0, 170, 255, 0, 170, 85, 255, 36, 145, 85, 255, 72, 121, 85, 255, 109, 97, 85, 255, 145,
        72, 85, 255, 182, 48, 85, 255, 218, 24, 85, 255, 255, 0, 85, 255, 0, 255, 0, 255, 36, 218,
        0, 255, 72, 182, 0, 255, 109, 145, 0, 255, 145, 109, 0, 255, 182, 72, 0, 255, 218, 36, 0,
        255, 255, 0, 0, 255,
    ];
    #[rustfmt::skip]
    let h8x4 = [8, 159, 72, 166, 141, 120, 245, 128, 131, 53, 165, 222, 225, 157, 225, 221, 221, 221, 221, 221, 29, 58, 78, 219, 182, 109, 19, 168, 105, 219, 182, 109];
    assert_eq!(encode_default(8, 4, &g8x4, Gamut::Srgb).as_ref(), &h8x4);

    let g4x8: [u8; 128] = [
        0, 0, 255, 255, 85, 0, 255, 255, 170, 0, 255, 255, 255, 0, 255, 255, 0, 36, 218, 255, 85,
        24, 218, 255, 170, 12, 218, 255, 255, 0, 218, 255, 0, 72, 182, 255, 85, 48, 182, 255, 170,
        24, 182, 255, 255, 0, 182, 255, 0, 109, 145, 255, 85, 72, 145, 255, 170, 36, 145, 255, 255,
        0, 145, 255, 0, 145, 109, 255, 85, 97, 109, 255, 170, 48, 109, 255, 255, 0, 109, 255, 0,
        182, 72, 255, 85, 121, 72, 255, 170, 60, 72, 255, 255, 0, 72, 255, 0, 218, 36, 255, 85,
        145, 36, 255, 170, 72, 36, 255, 255, 0, 36, 255, 0, 255, 0, 255, 85, 170, 0, 255, 170, 85,
        0, 255, 255, 0, 0, 255,
    ];
    #[rustfmt::skip]
    let h4x8 = [8, 96, 201, 38, 142, 136, 49, 176, 28, 164, 250, 205, 33, 222, 217, 221, 221, 157, 221, 221, 93, 133, 113, 219, 182, 109, 131, 52, 109, 220, 182, 109];
    assert_eq!(encode_default(4, 8, &g4x8, Gamut::Srgb).as_ref(), &h4x8);
}

#[test]
fn encode_golden_alpha() {
    // Any α < 255 flips the alpha layout (6×6 L grid + alpha channel). Pins
    // the alpha-DC/scale write and the alpha-weighted average. checkerboard
    // alternates opaque red / transparent blue → average is red at α≈132.
    let cb: [u8; 256] = [
        255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0,
        255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255,
        0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 0,
        255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0,
        0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255,
        0, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0,
        255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 255, 0, 0, 255,
        0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255,
        255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0,
        255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255,
        0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255,
    ];
    #[rustfmt::skip]
    let expected = [72, 128, 208, 116, 22, 0, 0, 132, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 182, 117, 219, 214, 117, 219, 54, 111, 155, 55, 15];
    assert_eq!(encode_default(8, 8, &cb, Gamut::Srgb).as_ref(), &expected);
}

#[test]
fn encode_fully_transparent() {
    // Every pixel α = 0 → the alpha-weighted sum is zero, so the average must
    // default to black rather than divide by zero (`avg_alpha > 0.0` guard).
    let hash = encode_default(4, 4, &[0u8; 4 * 4 * 4], Gamut::Srgb);
    #[rustfmt::skip]
    let expected = [72, 128, 0, 32, 16, 0, 0, 128, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 13];
    assert_eq!(hash.as_ref(), &expected);
}

#[test]
fn encode_alpha_gradient() {
    // A smooth left→right alpha ramp over a solid colour gives the alpha
    // channel a non-zero scale and real AC content — pins the alpha-scale
    // quantizer (the checkerboard's extreme α saturates it to a constant).
    let (w, h) = (8u32, 8u32);
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let idx = ((y * w + x) * 4) as usize;
            rgba[idx..idx + 4].copy_from_slice(&[
                200,
                60,
                40,
                (x as f64 / (w - 1) as f64 * 255.0) as u8,
            ]);
        }
    }
    #[rustfmt::skip]
    let expected = [72, 128, 71, 174, 20, 0, 192, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 134, 109, 219, 180, 109, 219, 182, 109, 219, 182, 13];
    assert_eq!(encode_default(w, h, &rgba, Gamut::Srgb).as_ref(), &expected);
}

/// With 4 bits and µ = 5 the levels run 0, 0.0583, 0.1337, 0.2310. Rounding
/// 0.182 on the companded scale picks 0.2310, but 0.1337 is nearer.
#[test]
fn nearest_code_is_judged_by_the_decoded_value() {
    let law = MuLaw::new(4, 5.0);
    assert_eq!(law.quantize(0.182), 10);
    assert_eq!(quantize::nearest(&law, 0.182, 1.0), 9);
    assert_eq!(quantize::nearest(&law, -0.182, 1.0), 5);
    assert_eq!(
        quantize::nearest(&law, 0.091, 0.5),
        9,
        "relative to the scale"
    );
    let extremes = [-9.0, 9.0].map(|v| quantize::nearest(&law, v, 1.0));
    assert_eq!(extremes, [0, 14]);
}

fn spectrum(ac: &[f64]) -> Spectrum {
    Spectrum {
        dc: 0.0,
        ac: ac.to_vec(),
        scale: ac.iter().fold(0.0, |m: f64, v| m.max(v.abs())),
    }
}

/// Against every scale code tried directly.
#[test]
fn the_scale_search_finds_the_smallest_error() {
    let law = MuLaw::new(4, 5.0);
    let spec = spectrum(&[0.3, -0.12, 0.05, 0.21, -0.27, 0.1853]);
    let loss = |code: u32| -> f64 {
        let scale = scale_value(code, 6, 0.5);
        let decoded = |v: f64| law.dequantize(quantize::nearest(&law, v, scale)) * scale;
        spec.ac.iter().map(|&v| (decoded(v) - v).powi(2)).sum()
    };
    let (code, codes) = quantize::fit_scale(&spec, &law, 6, 0.5);
    assert_ne!(code, 38, "premise: the peak alone would pick 38");
    for other in 1..64 {
        assert!(loss(code) <= loss(other), "{other} beats {code}");
        assert!(
            other >= code || loss(other) > loss(code),
            "a tie keeps the lower"
        );
    }
    let scale = scale_value(code, 6, 0.5);
    let want: Vec<u32> = spec
        .ac
        .iter()
        .map(|&v| quantize::nearest(&law, v, scale))
        .collect();
    assert_eq!(codes, want);
}

#[test]
fn a_flat_channel_is_all_centre_codes() {
    let law = MuLaw::new(4, 5.0);
    let flat = spectrum(&[0.0, 0.0]);
    assert_eq!(quantize::fit_scale(&flat, &law, 6, 0.5), (0, vec![7, 7]));
    assert_eq!(quantize::by_peak(&flat, &law), [7, 7]);
}

#[test]
fn alpha_codes_are_relative_to_the_peak() {
    let law = MuLaw::new(3, 5.0);
    assert_eq!(
        quantize::by_peak(&spectrum(&[0.2, -0.2, 0.0]), &law),
        [6, 0, 3]
    );
}
