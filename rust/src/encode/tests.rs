use super::*;
use crate::constants::{DEFAULT_TIER, OutputGamut};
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
            let (cached, built) = (grid::linear_table(g), grid::build_linear_table(g));
            for (i, (c, b)) in cached.iter().zip(built.iter()).enumerate() {
                assert_eq!(c.to_bits(), b.to_bits(), "{g:?} entry {i}");
            }
            // A second call returns the same table, not a rebuilt one.
            assert!(std::ptr::eq(grid::linear_table(g), grid::linear_table(g)));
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
            [9, 128, 76, 32, 16, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (255, 0, 0, Gamut::Srgb,
            [9, 128, 208, 116, 22, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (0, 255, 0, Gamut::Srgb,
            [9, 128, 238, 202, 24, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (0, 0, 255, Gamut::Srgb,
            [9, 128, 57, 29, 1, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (255, 255, 255, Gamut::Srgb,
            [9, 128, 127, 32, 16, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (0, 0, 0, Gamut::Srgb,
            [9, 128, 0, 32, 16, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        // Wide-gamut solids: the same pixels map through a different M1
        // matrix (and EOTF for ProPhoto) → distinct OKLAB and DC codes.
        (200, 100, 50, Gamut::DisplayP3,
            [9, 128, 79, 171, 21, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (220, 50, 30, Gamut::ProPhotoRgb,
            [9, 128, 85, 62, 22, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        // Adobe RGB (γ = 2.2 EOTF) and BT.2020 (PQ→Reinhard EOTF) are the two
        // source-gamut transfer arms no other golden vector exercises.
        (200, 100, 50, Gamut::AdobeRgb,
            [9, 128, 211, 171, 21, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
        (200, 100, 50, Gamut::Bt2020,
            [9, 128, 89, 52, 23, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109]),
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
    let one = [9, 128, 78, 233, 20, 0, 192, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109];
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
    let h8x4 = [9, 159, 72, 166, 173, 120, 53, 69, 7, 217, 113, 234, 217, 221, 29, 226, 221, 221, 221, 221, 29, 58, 110, 211, 182, 109, 19, 168, 109, 219, 182, 109];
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
    let h4x8 = [9, 96, 201, 38, 142, 136, 49, 176, 128, 222, 165, 19, 222, 221, 221, 217, 157, 221, 221, 221, 93, 5, 110, 219, 182, 109, 131, 164, 109, 227, 182, 109];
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
    let expected = [73, 128, 208, 116, 22, 0, 0, 148, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 54, 110, 219, 54, 114, 219, 54, 110, 219, 70, 14];
    assert_eq!(encode_default(8, 8, &cb, Gamut::Srgb).as_ref(), &expected);
}

/// Bright bars and a white block on near-black, optionally cut out to a disc:
/// hard edges that ring, so every part of the correction loop decides
/// something. The expected bytes come from spec/reference.py.
#[test]
fn encode_golden_hard_edges() {
    #[rustfmt::skip]
    let cases: &[(bool, u8, &str)] = &[
        (false, 0, "018f2d20d009c84c6d4ad1dd65da1e9e6516dd6005"),
        (false, 1, "098f2d207009c808db2845e6d9ddddf159e19d65629892b3a6716c0675d0c66e"),
        (false, 2, "118f2d205011cc217a998a00a58fb5e7e0e38ea9091fb313bef6e6622d3e075d79ef41e9\
             1e84efa507dd73cfbdf89eb30e3ef8de7befd5f81c740fbef7de7befbdf7de73efbdf79e\
             2531e2f55d5e1adec961dee1cddde1a15ae10e86e9c5dddddeddf1619edd299ed959dd1d"),
        (true, 0, "418f2ea0b0080e6b4e2a04bb32bb70c2b26ddba80d"),
        (true, 1, "498f2ea0b008026356233483c45333c372bcb268cea661d9c66ddbb84ddbc80d"),
        (true, 2, "518f2ea0b008047b4eabc302c4d3bac3f2b33242e4cb2bc4393c2bbc383c43d33b44bab3\
             4b43bc3bdb3bb3c3bbbbbdbbab3b3bbc88a3e66d722652d8c66958a671db366ed3366e9b\
             b46ddb366edba66ddb366de3b66ddbb66ddbb66ddbb66ddbb66ddbb66ddb36"),
    ];
    for &(cut_out, tier, expected) in cases {
        let mut rgba = Vec::new();
        for y in 0..20i32 {
            for x in 0..28i32 {
                rgba.extend_from_slice(&match (x, y) {
                    (9..12, _) => [250, 220, 30],
                    (_, 6) => [30, 60, 240],
                    (21.., 13..) => [235, 240, 238],
                    _ => [22, 20, 28],
                });
                let outside = (x - 13).pow(2) + (y - 10).pow(2) > 70;
                rgba.push(if cut_out && outside { 0 } else { 255 });
            }
        }
        let hash = encode(28, 20, &rgba, Gamut::Srgb, tier);
        let hex: String = hash.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, expected, "cut out: {cut_out}, tier {tier}");
    }
}

#[test]
fn encode_fully_transparent() {
    // Every pixel α = 0 → the alpha-weighted sum is zero, so the average must
    // default to black rather than divide by zero (`avg_alpha > 0.0` guard).
    let hash = encode_default(4, 4, &[0u8; 4 * 4 * 4], Gamut::Srgb);
    #[rustfmt::skip]
    let expected = [73, 128, 0, 32, 16, 0, 0, 128, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 13];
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
    let expected = [73, 128, 71, 174, 20, 0, 192, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 134, 109, 219, 166, 109, 219, 182, 109, 219, 182, 13];
    assert_eq!(encode_default(w, h, &rgba, Gamut::Srgb).as_ref(), &expected);
}

/// Every pixel's shares, and every cell's, add up to the same total.
#[test]
fn shares_divide_a_line_evenly() {
    for (n, cells) in [(1, 1), (7, 1), (7, 3), (6, 3), (9, 8), (64, 64)] {
        let shares = grid::shares(n, cells);
        let mut got = vec![0.0; cells];
        for parts in &shares {
            assert_eq!(parts.iter().map(|p| p.1).sum::<f64>(), cells as f64);
            for &(cell, share) in parts {
                assert!(share > 0.0);
                got[cell] += share;
            }
        }
        assert_eq!(got, vec![n as f64; cells], "{n} into {cells}");
    }
    assert_eq!(grid::shares(3, 2)[1], [(0, 1.0), (1, 1.0)]);
}

/// Black and white average to half the light, which is far brighter than half
/// way between the two levels.
#[test]
fn a_cell_holds_the_average_light() {
    let mut rgba = solid(2, 1, 0, 0, 0, 255);
    rgba[4..7].fill(255);
    let grid = Grid::new(&rgba, (2, 1), (1, 1), Gamut::Srgb);
    assert_eq!(grid.channels.len(), 3);
    let want = 0.5f64.cbrt();
    assert!(
        (grid.channels[0][0] - want).abs() < 1e-7,
        "{}",
        grid.channels[0][0]
    );
}

/// The hidden colour of a transparent pixel must not show anywhere.
#[test]
fn transparent_pixels_have_no_colour() {
    let picture = |hidden: u8| {
        let mut rgba = solid(4, 2, 200, 60, 40, 255);
        rgba[..12].copy_from_slice(&[hidden, 0, hidden, 0, 90, 90, 90, 128, 0, hidden, 0, 0]);
        Grid::new(&rgba, (4, 2), (3, 2), Gamut::Srgb).channels
    };
    let grid = picture(0);
    assert_eq!(grid, picture(255));
    assert_eq!(grid.len(), 4);
    // Three pixels into two cells: the first cell is 3/4 hidden and 1/4 half
    // visible.
    assert!((grid[3][0] - 0.25 * 128.0 / 255.0).abs() < 1e-15);
}

fn planes(l: &[f64], a: &[f64], b: &[f64]) -> Vec<Vec<f64>> {
    vec![l.to_vec(), a.to_vec(), b.to_vec()]
}

#[test]
fn only_what_is_outside_the_nearby_range_is_corrected() {
    // Twenty cells in a row: one bright red cell at 0, the rest dark grey.
    let mut l = [0.2; 20];
    let mut a = [0.0; 20];
    (l[0], a[0]) = (0.6, 0.2);
    let target = planes(&l, &a, &[0.0; 20]);
    let grid = Grid {
        w: 20,
        h: 1,
        channels: target.clone(),
    };
    let limits = Limits::new(&target, &grid);
    let at = |i: usize, l: f64, a: f64, b: f64| {
        limits.correction(i, &planes(&[l; 20], &[a; 20], &[b; 20]))
    };
    let near = |got: [f64; 4], want: [f64; 4]| {
        assert!(
            got.iter().zip(want).all(|(g, w)| (g - w).abs() < 1e-12),
            "{got:?} for {want:?}"
        );
    };
    near(at(8, 0.5, 0.15, 0.0), [0.0; 4]);
    near(at(9, 0.5, 0.15, 0.0), [-0.3, -0.15, 0.0, 0.0]);
    near(at(8, 0.1, -0.05, 0.0), [0.1, 0.05, 0.0, 0.0]);
    // Between red and grey nothing is as yellow as this. The diagonal is
    // further out than b alone would be, so both a and b move.
    near(at(0, 0.2, 0.2, 0.1), [0.0, 0.0, -0.1, 0.0]);
    near(at(9, 0.2, 0.1, 0.1), [0.0, -0.1, -0.1, 0.0]);
}

/// The reach is the same down a column as along a row.
#[test]
fn the_range_reaches_eight_cells_both_ways() {
    for (w, h) in [(20, 1), (1, 20)] {
        let mut l = [0.2; 20];
        l[10] = 0.9;
        let target = planes(&l, &[0.0; 20], &[0.0; 20]);
        let limits = Limits::new(
            &target,
            &Grid {
                w,
                h,
                channels: target.clone(),
            },
        );
        let shown = planes(&[0.9; 20], &[0.0; 20], &[0.0; 20]);
        let clean: Vec<usize> = (0..20)
            .filter(|&i| limits.correction(i, &shown)[0] == 0.0)
            .collect();
        assert_eq!(clean, (2..=18).collect::<Vec<_>>(), "{w}x{h}");
    }
}

#[test]
fn seen_clips_to_what_a_screen_shows() {
    let mut shown = seen(vec![
        vec![1.3, 0.5],
        vec![0.0, 0.01],
        vec![0.0, 0.02],
        vec![-0.2, 1.2],
    ]);
    let opacity = shown.pop().unwrap();
    assert_eq!(opacity, [0.0, 1.0]);
    let want = [[1.0, 0.5], [0.0, 0.01], [0.0, 0.02]];
    for (got, want) in shown.iter().flatten().zip(want.iter().flatten()) {
        assert!((got - want).abs() < 1e-6, "{got} for {want}");
    }
}

/// Against every scale code tried directly.
#[test]
fn the_scale_search_finds_the_smallest_error() {
    let law = MuLaw::new(4, 5.0);
    let ac = [0.3, -0.12, 0.05, 0.21, -0.27, 0.1853];
    let codes = |code: u32| -> Vec<u32> {
        let scale = scale_value(code, 6, 0.5);
        ac.iter().map(|&v| law.nearest(v, scale)).collect()
    };
    let read = |code: u32| -> Vec<f64> {
        let scale = scale_value(code, 6, 0.5);
        codes(code)
            .iter()
            .map(|&q| law.dequantize(q) * scale)
            .collect()
    };
    let loss = |code: u32| -> f64 {
        read(code)
            .iter()
            .zip(ac)
            .map(|(d, v)| (d - v).powi(2))
            .sum()
    };
    let got = fit(&ac, &law, 6, 0.5);
    assert_ne!(got.scale, 38, "premise: the peak alone would pick 38");
    for other in 1..64 {
        assert!(
            loss(got.scale) <= loss(other),
            "{other} beats {}",
            got.scale
        );
        assert!(
            other >= got.scale || loss(other) > loss(got.scale),
            "a tie keeps the lower"
        );
    }
    assert_eq!((got.codes, got.ac), (codes(got.scale), read(got.scale)));
}

#[test]
fn a_flat_channel_is_all_centre_codes() {
    let law = MuLaw::new(4, 5.0);
    let flat = fit(&[0.0, 9.9e-11], &law, 6, 0.5);
    assert_eq!(
        (flat.scale, flat.codes, flat.ac),
        (0, vec![7, 7], vec![0.0, 0.0])
    );
    // The floor is strict.
    assert_eq!(fit(&[0.0, -1e-10], &law, 6, 0.5).scale, 1);
}

/// A black square on white. Without corrections the white around it ripples
/// down to a visible grey.
#[test]
fn flat_areas_beside_an_edge_stay_flat() {
    let mut rgba = solid(64, 64, 255, 255, 255, 255);
    for y in 24..40 {
        for x in 24..40 {
            rgba[(y * 64 + x) * 4..][..3].fill(0);
        }
    }
    for (tier, darkest) in [(0, 235), (1, 235), (2, 235)] {
        let hash = encode(64, 64, &rgba, Gamut::Srgb, tier);
        let (w, h, out) = crate::decode::decode(&hash, u32::MAX, u32::MAX, OutputGamut::Srgb);
        // Rows further than the reach from the square.
        let clear = h as usize * 24 / 64 - 8;
        let got = out[..clear * w as usize * 4].iter().min().copied();
        assert!(got.is_none_or(|v| v >= darkest), "tier {tier}: {got:?}");
    }
}

/// Scales 1 and 2 both miss 1.5 by a half, so the lower one is written.
#[test]
fn a_tie_between_scales_keeps_the_lower_one() {
    let law = MuLaw::from_values(vec![-1.0, 0.0, 1.0, 1.0]);
    let coded = quantize::fit(&[1.5], &law, 2, 3.0);
    assert_eq!(
        (coded.scale, coded.codes, coded.ac),
        (1, vec![2], vec![1.0])
    );
}

/// Only a channel below the noise threshold is written as flat.
#[test]
fn a_channel_at_the_noise_threshold_is_not_flat() {
    let law = MuLaw::new(4, 5.0);
    assert_eq!(quantize::fit(&[0.9e-10], &law, 5, 0.5).scale, 0);
    assert_eq!(quantize::fit(&[1e-10], &law, 5, 0.5).scale, 1);
}
