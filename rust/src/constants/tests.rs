use super::color::*;
use super::*;
use crate::math_utils::matvec3;

fn matmul3(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut c = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            for k in 0..3 {
                c[i][j] += a[i][k] * b[k][j];
            }
        }
    }
    c
}

fn identity_error(m: &[[f64; 3]; 3]) -> f64 {
    let mut err = 0.0_f64;
    for (i, row) in m.iter().enumerate() {
        for (j, value) in row.iter().enumerate() {
            let expected = if i == j { 1.0 } else { 0.0 };
            err = err.max((value - expected).abs());
        }
    }
    err
}

#[test]
fn m2_times_m2_inv_is_identity() {
    let product = matmul3(&M2, &M2_INV);
    assert!(
        identity_error(&product) < 5e-8,
        "M2 × M2_INV should be identity"
    );
}

#[test]
fn m1_srgb_times_m1_inv_srgb_is_identity() {
    let product = matmul3(&M1_SRGB, &M1_INV_SRGB);
    assert!(
        identity_error(&product) < 5e-8,
        "M1[sRGB] × M1_INV[sRGB] should be identity"
    );
}

#[test]
fn output_inverse_matrices_invert_their_m1() {
    // Each display-output gamut's M1_INV must be the inverse of its M1.
    for (name, m1, m1_inv) in [
        ("Display P3", &M1_DISPLAY_P3, &M1_INV_DISPLAY_P3),
        ("Adobe RGB", &M1_ADOBE_RGB, &M1_INV_ADOBE_RGB),
    ] {
        let product = matmul3(m1, m1_inv);
        assert!(
            identity_error(&product) < 5e-8,
            "M1[{name}] × M1_INV[{name}] should be identity"
        );
    }
}

#[test]
fn output_gamut_selectors_resolve() {
    // sRGB / P3 / Adobe are real output gamuts; BT.2020 / ProPhoto fall back
    // to sRGB (no clean SDR display inverse).
    assert_eq!(*OutputGamut::Srgb.m1_inv_matrix(), M1_INV_SRGB);
    assert_eq!(*OutputGamut::DisplayP3.m1_inv_matrix(), M1_INV_DISPLAY_P3);
    assert_eq!(*OutputGamut::AdobeRgb.m1_inv_matrix(), M1_INV_ADOBE_RGB);
    assert!(OutputGamut::AdobeRgb.uses_adobe_gamma());
    assert!(!OutputGamut::DisplayP3.uses_adobe_gamma());
    assert!(!OutputGamut::Srgb.uses_adobe_gamma());
}

#[test]
fn m1_white_point_mapping() {
    let gamuts: &[(&str, &[[f64; 3]; 3])] = &[
        ("sRGB", &M1_SRGB),
        ("Display P3", &M1_DISPLAY_P3),
        ("Adobe RGB", &M1_ADOBE_RGB),
        ("BT.2020", &M1_BT2020),
        ("ProPhoto RGB", &M1_PROPHOTO_RGB),
    ];
    for (name, m1) in gamuts {
        let w = matvec3(m1, [1.0, 1.0, 1.0]);
        let err = (w[0] - 1.0)
            .abs()
            .max((w[1] - 1.0).abs())
            .max((w[2] - 1.0).abs());
        assert!(
            err < 1e-8,
            "M1[{name}] × (1,1,1) should ≈ (1,1,1), err={err}"
        );
    }
}

#[test]
fn m2_white_maps_to_l1_a0_b0() {
    let r = matvec3(&M2, [1.0, 1.0, 1.0]);
    assert!((r[0] - 1.0).abs() < 5e-8, "M2×(1,1,1) L should ≈ 1");
    assert!(r[1].abs() < 5e-8, "M2×(1,1,1) a should ≈ 0");
    assert!(r[2].abs() < 5e-8, "M2×(1,1,1) b should ≈ 0");
}

#[test]
fn hash_lengths_match_the_spec_table() {
    assert_eq!(PREFIX_BITS, 54);
    let lengths = [false, true].map(|alpha| [0, 1, 2].map(|tier| body_len_bytes(alpha, tier)));
    assert_eq!(lengths, [[21, 32, 108], [21, 32, 103]]);
}

#[test]
fn codes_above_the_top_tier_are_reserved() {
    let valid: Vec<u8> = (0..=255).filter(|&t| is_valid_tier(t)).collect();
    assert_eq!(valid, [COMPACT_TIER, DEFAULT_TIER, MAX_TIER]);
    assert_eq!([0, 1, 2].map(render_level), [0, 0, 1]);
}

#[test]
fn only_display_gamuts_are_output_gamuts() {
    use OutputGamut as Out;
    assert_eq!(Out::try_from(Gamut::Srgb), Ok(Out::Srgb));
    assert_eq!(Out::try_from(Gamut::DisplayP3), Ok(Out::DisplayP3));
    assert_eq!(Out::try_from(Gamut::AdobeRgb), Ok(Out::AdobeRgb));
    for source in [Gamut::Bt2020, Gamut::ProPhotoRgb] {
        let error = Out::try_from(source).unwrap_err();
        assert_eq!(error, UnsupportedOutputGamut(source));
        assert!(error.to_string().starts_with(&format!("{source:?} is not")));
    }
}
