use super::*;

fn noise(n: usize) -> Vec<f64> {
    let mut state = 0x1234_5678_u32;
    (0..n)
        .map(|_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 8) as f64 / (1u32 << 24) as f64 - 0.5
        })
        .collect()
}

/// The sum as the spec writes it, one coefficient at a time.
fn one_by_one(channel: &[f64], w: usize, h: usize, (cx, cy): (usize, usize)) -> f64 {
    let basis = |dim: usize, freq: usize, pos: usize| {
        portable_cos(PI / dim as f64 * freq as f64 * (pos as f64 + 0.5))
    };
    if cx >= w || cy >= h {
        return 0.0;
    }
    let mut sum = 0.0;
    for y in 0..h {
        for x in 0..w {
            sum += channel[y * w + x] * basis(w, cx, x) * basis(h, cy, y);
        }
    }
    sum / (w * h) as f64
}

/// Bit for bit, for lists of every length around the lane width, with
/// frequencies the raster cannot represent mixed in.
#[test]
fn forward_is_the_direct_sum() {
    let all: Vec<(usize, usize)> = (0..36).skip(1).map(|i| (i % 6, i / 6)).collect();
    for (w, h) in [(1, 1), (1, 9), (7, 1), (5, 4), (13, 11)] {
        let channel = noise(w * h);
        for n in 0..=all.len() {
            let coeffs = &all[..n];
            let (cos_x, cos_y) = CosTable::pair(w, h, coeffs);
            let got = forward(&channel, (w, h), coeffs, (&cos_x, &cos_y));
            let want: Vec<f64> = coeffs
                .iter()
                .map(|&c| one_by_one(&channel, w, h, c))
                .collect();
            assert_eq!(got.ac, want, "{w}x{h} n={n}");
            assert_eq!(got.dc, channel.iter().sum::<f64>() / (w * h) as f64);
            let peak = want.iter().fold(0.0, |m: f64, v| m.max(v.abs()));
            assert_eq!(got.scale, peak, "{w}x{h} n={n}");
        }
    }
}

#[test]
fn a_constant_channel_has_no_ac() {
    let coeffs = [(1, 0), (0, 1), (2, 1)];
    let (cos_x, cos_y) = CosTable::pair(5, 3, &coeffs);
    let flat = forward(&[0.3; 15], (5, 3), &coeffs, (&cos_x, &cos_y));
    assert!((flat.dc - 0.3).abs() < 1e-15);
    assert_eq!((flat.ac, flat.scale), (vec![0.0; 3], 0.0));
}

/// The floor is strict: a peak of exactly 1e-10 is kept, and anything below it
/// is treated as rounding noise.
#[test]
fn the_noise_floor_is_strict() {
    // Tables of one entry each, set to 1, so the coefficient is the pixel.
    let one = || CosTable {
        dim: 1,
        values: vec![1.0],
    };
    let peak = |v: f64| forward(&[v], (1, 1), &[(0, 0)], (&one(), &one())).scale;
    assert_eq!(peak(1e-10), 1e-10);
    assert_eq!(peak(9.9e-11), 0.0);
}

/// Every frequency of a small raster, so the transform is complete.
#[test]
fn inverse_undoes_forward() {
    let (w, h) = (7, 5);
    let channel = noise(w * h);
    let coeffs: Vec<(usize, usize)> = (1..w * h).map(|i| (i % w, i / w)).collect();
    let (cos_x, cos_y) = CosTable::pair(w, h, &coeffs);
    let cos = (&cos_x, &cos_y);
    let spectrum = forward(&channel, (w, h), &coeffs, cos);
    for (i, want) in channel.iter().enumerate() {
        let got = inverse_at(spectrum.dc, &spectrum.ac, &coeffs, (i % w, i / w), cos);
        assert!((got - want).abs() < 1e-12, "pixel {i}: {got} for {want}");
    }
}

#[test]
fn tables_cover_exactly_the_frequencies_a_raster_can_show() {
    let (cos_x, cos_y) = CosTable::pair(4, 9, &[(6, 2), (1, 0)]);
    assert_eq!((cos_x.values.len(), cos_y.values.len()), (4 * 4, 9 * 3));
    assert_eq!(cos_x.row(0), [1.0; 4]);
}
