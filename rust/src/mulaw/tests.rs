use super::*;

const MU: f64 = 5.0;

#[test]
fn levels_are_symmetric_and_rise_from_minus_one_to_one() {
    for bits in [3u32, 4, 5] {
        let law = MuLaw::new(bits, MU);
        let top = law.max_code();
        assert_eq!(top, (1 << bits) - 2);
        assert!((law.dequantize(top) - 1.0).abs() < 1e-15);
        assert_eq!(law.dequantize(law.zero()), 0.0);
        assert_eq!(law.zero(), top / 2);
        for code in 0..top {
            assert!(law.dequantize(code) < law.dequantize(code + 1));
            let mirrored = -law.dequantize(top - code);
            assert!((law.dequantize(code) - mirrored).abs() < 1e-15);
        }
        // The top code is never written, and reads as the one below it.
        assert_eq!(law.dequantize(top + 1), law.dequantize(top));
    }
}

/// Against every code tried directly, at and between the levels.
#[test]
fn nearest_is_the_closest_level() {
    for bits in [3u32, 4, 5] {
        let law = MuLaw::new(bits, MU);
        for i in -300..=300 {
            let v = i as f64 / 250.0;
            for scale in [1.0, 0.4] {
                let off = |code: u32| (law.dequantize(code) * scale - v).abs();
                let best = (0..=law.max_code()).fold(0, |b, c| if off(c) < off(b) { c } else { b });
                assert_eq!(
                    law.nearest(v, scale),
                    best,
                    "bits={bits} v={v} scale={scale}"
                );
            }
        }
        for code in 0..=law.max_code() {
            assert_eq!(law.nearest(law.dequantize(code) * 0.4, 0.4), code);
        }
    }
}

/// With 2 bits the middle one of three levels is 0, so half of either other is
/// exactly between two.
#[test]
fn a_tie_keeps_the_lower_code() {
    let law = MuLaw::new(2, MU);
    let halves = [0, 2].map(|code| law.dequantize(code) / 2.0);
    assert_eq!(halves.map(|v| law.nearest(v, 1.0)), [0, 1]);
}

/// Halfway between two levels, the lower code is written. Real levels never
/// give an exact tie, so these are round numbers.
#[test]
fn a_tie_between_levels_keeps_the_lower_code() {
    let law = MuLaw::from_values(vec![-1.0, 0.0, 1.0, 1.0]);
    assert_eq!(law.nearest(1.0, 2.0), 1);
    assert_eq!(law.nearest(-1.0, 2.0), 0);
    assert_eq!(law.nearest(1.25, 2.0), 2);
}
