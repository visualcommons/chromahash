use super::*;

const MU: f64 = 5.0;

#[test]
fn roundtrip_extremes() {
    for &v in &[-1.0, -0.5, 0.0, 0.5, 1.0] {
        let c = mu_compress(v, MU);
        let rt = mu_expand(c, MU);
        assert!(
            (rt - v).abs() < 1e-12,
            "µ-law roundtrip failed at v={v}: got {rt}"
        );
    }
}

#[test]
fn compressed_range() {
    assert!((mu_compress(1.0, MU) - 1.0).abs() < 1e-12);
    assert!((mu_compress(-1.0, MU) + 1.0).abs() < 1e-12);
    assert!((mu_compress(0.0, MU)).abs() < 1e-12);
}

#[test]
fn zero_is_exact() {
    // The defining property: 0.0 quantizes to the center index and
    // dequantizes back to exactly 0.0 at every bit width.
    for bits in [3u32, 4, 5] {
        let center = (1u32 << (bits - 1)) - 1;
        assert_eq!(MuLaw::new(bits, MU).quantize(0.0), center, "bits={bits}");
        assert_eq!(MuLaw::new(bits, MU).dequantize(center), 0.0, "bits={bits}");
    }
}

#[test]
fn extremes_quantize_to_bounds() {
    for bits in [3u32, 4, 5] {
        let max_idx = (1u32 << bits) - 2;
        assert_eq!(MuLaw::new(bits, MU).quantize(-1.0), 0);
        assert_eq!(MuLaw::new(bits, MU).quantize(1.0), max_idx);
    }
}

#[test]
fn top_code_clamps_on_dequantize() {
    // The never-written top code (2^bits − 1) must decode like 2^bits − 2.
    for bits in [3u32, 4, 5] {
        let top = (1u32 << bits) - 1;
        assert_eq!(
            MuLaw::new(bits, MU).dequantize(top),
            MuLaw::new(bits, MU).dequantize(top - 1)
        );
    }
}

#[test]
fn quantize_roundtrip_preserves_sign() {
    for bits in [3u32, 4, 5] {
        for &v in &[-0.9, -0.5, -0.1, 0.1, 0.5, 0.9] {
            let q = MuLaw::new(bits, MU).quantize(v);
            let dq = MuLaw::new(bits, MU).dequantize(q);
            if v > 0.0 {
                assert!(dq >= 0.0, "sign should be preserved for v={v}");
            } else {
                assert!(dq <= 0.0, "sign should be preserved for v={v}");
            }
        }
    }
}

#[test]
fn symmetric_codes() {
    // With an odd level count, +v and −v should land symmetrically
    // around the center code.
    for bits in [3u32, 4, 5] {
        let center = (1u32 << (bits - 1)) - 1;
        for &v in &[0.1, 0.3, 0.7] {
            let qp = MuLaw::new(bits, MU).quantize(v);
            let qn = MuLaw::new(bits, MU).quantize(-v);
            assert_eq!(
                qp - center,
                center - qn,
                "codes for ±{v} not symmetric at bits={bits}"
            );
        }
    }
}

#[test]
fn values_outside_the_range_clamp() {
    let law = MuLaw::new(4, MU);
    assert_eq!((law.quantize(-9.0), law.quantize(9.0)), (0, law.max_code()));
    assert_eq!(law.max_code(), 14);
}
