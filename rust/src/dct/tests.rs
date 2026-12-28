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

/// The sums as the spec writes them: along each row, then down.
fn by_the_text(plane: &[f64], (w, h): (usize, usize), (cx, cy): (usize, usize)) -> f64 {
    let basis = |dim: usize, freq: usize, pos: usize| {
        portable_cos(PI / dim as f64 * freq as f64 * (pos as f64 + 0.5))
    };
    if cx >= w || cy >= h {
        return 0.0;
    }
    let mut total = 0.0;
    for y in 0..h {
        let mut row = 0.0;
        for x in 0..w {
            row += plane[y * w + x] * basis(w, cx, x);
        }
        total += row * basis(h, cy, y);
    }
    total / (w * h) as f64
}

/// Bit for bit, with frequencies the raster cannot represent mixed in.
#[test]
fn forward_is_the_sum_in_the_spec() {
    let coeffs: Vec<(usize, usize)> = (1..36).map(|i| (i % 6, i / 6)).collect();
    for (w, h) in [(1, 1), (1, 9), (7, 1), (5, 4), (13, 11)] {
        let plane = noise(w * h);
        let (dc, ac) = Transform::new(w, h, &coeffs).forward(&plane, 20);
        let want = |c| by_the_text(&plane, (w, h), c);
        assert_eq!(dc, want((0, 0)), "{w}x{h}");
        let all: Vec<f64> = coeffs[..20].iter().map(|&c| want(c)).collect();
        assert_eq!(ac, all, "{w}x{h}");
    }
}

/// Every frequency of a small raster, so the transform is complete.
#[test]
fn both_inverses_undo_forward() {
    let (w, h) = (7, 5);
    let plane = noise(w * h);
    let mut coeffs: Vec<(usize, usize)> = (1..w * h).map(|i| (i % w, i / w)).collect();
    // The raster cannot hold these, so they must be ignored.
    coeffs.extend([(w, 0), (0, h)]);
    let dct = Transform::new(w, h, &coeffs);
    let (dc, mut ac) = dct.forward(&plane, coeffs.len());
    let real = w * h - 1;
    assert_eq!(ac[real..], [0.0, 0.0]);
    ac[real..].fill(9.0);
    let cos = (&dct.cos_x, &dct.cos_y);
    for (i, (want, whole)) in plane.iter().zip(dct.inverse(dc, &ac)).enumerate() {
        let one = inverse_at(dc, &ac[..real], &coeffs, (i % w, i / w), cos);
        assert!((one - want).abs() < 1e-12, "pixel {i}: {one} for {want}");
        assert!(
            (whole - want).abs() < 1e-12,
            "pixel {i}: {whole} for {want}"
        );
    }
}

#[test]
fn tables_cover_exactly_the_frequencies_a_raster_can_show() {
    let (cos_x, cos_y) = CosTable::pair(4, 9, &[(6, 2), (1, 0)]);
    assert_eq!((cos_x.values.len(), cos_y.values.len()), (4 * 4, 9 * 3));
    assert_eq!(cos_x.row(0), [1.0; 4]);
}
