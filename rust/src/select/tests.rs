use super::*;
use crate::constants::{DEFAULT_TIER, MAX_TIER, ac_layout, render_level};

const SEL_ANISO_Q12: i64 = SEL_WEIGHTS_Q12[0].0;
const SEL_HV_Q12: i64 = SEL_WEIGHTS_Q12[0].1;
const ANISO: f64 = SEL_ANISO_Q12 as f64 / SEL_ONE as f64;
const HV: f64 = SEL_HV_Q12 as f64 / SEL_ONE as f64;

fn size(byte: u8, tier: u8) -> (usize, usize) {
    let (w, h) = decode_output_size(byte, tier);
    (w as usize, h as usize)
}

/// The order without the direction weights.
fn unweighted(byte: u8, tier: u8, k: usize) -> Vec<(usize, usize)> {
    SelectionOrder::weighted(byte, tier, 0, 0, k)
        .take(k)
        .to_vec()
}

/// Sorting only a prefix gives the same prefix as sorting everything, with the
/// format's weights and with none, where many candidates tie on the key.
#[test]
fn a_prefix_matches_the_full_sort() {
    for tier in 0..=MAX_TIER {
        for byte in 0u8..=255 {
            for (aniso, hv) in [(SEL_ANISO_Q12, SEL_HV_Q12), (0, 0)] {
                let (w, h) = size(byte, tier);
                let n = w * h - 1;
                let full = SelectionOrder::weighted(byte, tier, aniso, hv, usize::MAX);
                assert_eq!(full.coeffs.len(), n, "every frequency but DC");
                for need in [0, 1, 2, 7, 28, n / 2, n - 1, n, n + 9] {
                    let part = SelectionOrder::weighted(byte, tier, aniso, hv, need);
                    let k = need.min(n);
                    assert_eq!(part.coeffs, full.coeffs[..k], "{byte} {tier} {need}");
                }
            }
        }
    }
}

/// The spec orders on an integer key. What it stands for is
/// `priority · (1 + aniso·sin²2θ) · (1 + hv·cos2θ)` over the reals.
#[test]
fn the_integer_key_orders_like_the_real_valued_weight() {
    for byte in 0u8..=255 {
        let (w, h) = size(byte, 0);
        let mut real: Vec<(f64, usize, usize)> = Vec::new();
        for (cx, cy) in (0..h).flat_map(|cy| (0..w).map(move |cx| (cx, cy))).skip(1) {
            let (px, py) = ((cx * h) as f64, (cy * w) as f64);
            let p = px * px + py * py;
            let sin2_2t = (2.0 * px * py) * (2.0 * px * py) / (p * p);
            let cos_2t = (px * px - py * py) / p;
            let key = p * (1.0 + ANISO * sin2_2t) * (1.0 + HV * cos_2t);
            real.push((key, cx, cy));
        }
        real.sort_by(|a, b| a.0.total_cmp(&b.0).then((a.1, a.2).cmp(&(b.1, b.2))));
        let want: Vec<_> = real.iter().take(28).map(|&(_, cx, cy)| (cx, cy)).collect();
        assert_eq!(SelectionOrder::new(byte, 0, 28).take(28), want, "{byte}");
    }
}

/// A JavaScript `number` must hold the key exactly.
#[test]
fn the_key_stays_inside_53_bits() {
    for tier in 0..=MAX_TIER {
        for byte in 0u8..=255 {
            let (w, h) = size(byte, tier);
            for (cx, cy) in [(w - 1, h - 1), (w - 1, 0), (0, h - 1)] {
                let (px, py) = ((cx * h) as u64, (cy * w) as u64);
                assert!(selection_key(px, py, SEL_ANISO_Q12, SEL_HV_Q12) < 1 << 53);
            }
        }
    }
}

/// `take` relies on this: no tier asks for more than its smallest grid holds.
#[test]
fn every_tier_fits_its_smallest_grid() {
    for tier in 0..=MAX_TIER {
        let smallest = (0..=255).map(|b| size(b, tier)).map(|(w, h)| w * h - 1);
        let smallest = smallest.min().unwrap();
        for layout in [ac_layout(false, tier), ac_layout(true, tier)] {
            let need = layout.l.count.max(layout.c.count).max(layout.alpha.count);
            assert!(need <= smallest, "tier {tier}: {need} of {smallest}");
        }
    }
}

#[test]
#[should_panic(expected = "out of range")]
fn taking_more_than_was_asked_for_panics() {
    SelectionOrder::new(128, 1, 5).take(6);
}

/// On a square, (1,1) has a lower frequency than (0,2). Diagonal detail is
/// harder to see, so tier 0 puts (0,2) first. The other tiers have room for
/// both, and go by frequency alone.
#[test]
fn diagonals_wait_for_the_axes_at_tier_0_only() {
    let order = SelectionOrder::new(128, 0, 4);
    assert_eq!(order.take(4), [(0, 1), (1, 0), (0, 2), (1, 1)]);
    for tier in 1..=MAX_TIER {
        let order = SelectionOrder::new(128, tier, 4);
        assert_eq!(order.take(4), [(0, 1), (1, 0), (1, 1), (0, 2)]);
    }
}

#[test]
fn unweighted_square_order_is_by_radius() {
    let radius_order = [
        (0, 1),
        (1, 0),
        (1, 1),
        (0, 2),
        (2, 0),
        (1, 2),
        (2, 1),
        (2, 2),
        (0, 3),
    ];
    assert_eq!(unweighted(128, 0, 9), radius_order);
}

/// Doubling the grid leaves the low frequencies where they were.
#[test]
fn the_low_frequencies_do_not_depend_on_the_tier() {
    for byte in [0u8, 64, 128, 255] {
        let low = SelectionOrder::new(byte, DEFAULT_TIER, 26);
        let high = SelectionOrder::new(byte, MAX_TIER, 26);
        if (size(byte, 1).0 * 2, size(byte, 1).1 * 2) == size(byte, 2) {
            assert_eq!(low.take(26), high.take(26), "{byte}");
        }
    }
    assert!(render_level(MAX_TIER) > render_level(DEFAULT_TIER));
}
