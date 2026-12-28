use super::*;

/// Create a solid-color RGBA image.
fn solid_image(w: u32, h: u32, r: u8, g: u8, b: u8, a: u8) -> Vec<u8> {
    let pixel_count = (w * h) as usize;
    let mut rgba = vec![0u8; pixel_count * 4];
    for i in 0..pixel_count {
        rgba[i * 4] = r;
        rgba[i * 4 + 1] = g;
        rgba[i * 4 + 2] = b;
        rgba[i * 4 + 3] = a;
    }
    rgba
}

/// Create a horizontal gradient RGBA image.
fn horizontal_gradient(w: u32, h: u32) -> Vec<u8> {
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let t = x as f64 / (w - 1).max(1) as f64;
            let idx = ((y * w + x) * 4) as usize;
            rgba[idx] = (t * 255.0) as u8;
            rgba[idx + 1] = ((1.0 - t) * 255.0) as u8;
            rgba[idx + 2] = 128;
            rgba[idx + 3] = 255;
        }
    }
    rgba
}

/// The default encode must stay exactly 32 bytes.
///
/// The tier codes are ordered by quality, so `DEFAULT_TIER` is 1 and a bare
/// `0` selects the 21-byte compact tier. Nothing about that mistake fails to
/// compile and nothing about it fails to decode — only the byte count moves.
/// This is the guard for it.
#[test]
fn default_encode_is_32_bytes() {
    let rgba = solid_image(4, 4, 128, 128, 128, 255);
    assert_eq!(
        ChromaHash::encode(4, 4, &rgba, Gamut::Srgb)
            .as_bytes()
            .len(),
        32
    );
    assert_eq!(
        ChromaHash::encode_with_quality(4, 4, &rgba, Gamut::Srgb, DEFAULT_TIER)
            .as_bytes()
            .len(),
        32
    );
    // ...and the compact tier is genuinely a different, smaller code.
    assert_eq!(
        ChromaHash::encode_with_quality(4, 4, &rgba, Gamut::Srgb, COMPACT_TIER)
            .as_bytes()
            .len(),
        21
    );
    assert_eq!(
        ChromaHash::encode(4, 4, &rgba, Gamut::Srgb).as_bytes(),
        ChromaHash::encode_with_quality(4, 4, &rgba, Gamut::Srgb, DEFAULT_TIER).as_bytes()
    );
}

#[test]
fn has_alpha_flag_set_correctly() {
    // The hasAlpha flag is bit 6 of the byte-0 descriptor.
    let rgba_opaque = solid_image(4, 4, 128, 128, 128, 255);
    let hash = ChromaHash::encode(4, 4, &rgba_opaque, Gamut::Srgb);
    assert_eq!(
        (hash.as_bytes()[0] >> 6) & 1,
        0,
        "opaque image should not have alpha flag"
    );

    let rgba_alpha = solid_image(4, 4, 128, 128, 128, 128);
    let hash = ChromaHash::encode(4, 4, &rgba_alpha, Gamut::Srgb);
    assert_eq!(
        (hash.as_bytes()[0] >> 6) & 1,
        1,
        "semi-transparent image should have alpha flag"
    );
}

#[test]
fn decode_solid_color_pixels_exactly_uniform() {
    // A solid color stores all-zero AC,
    // so every decoded pixel must be bit-identical — not just close.
    let rgba = solid_image(4, 4, 128, 128, 128, 255);
    let hash = ChromaHash::encode(4, 4, &rgba, Gamut::Srgb);
    let (w, h, pixels) = hash.decode();

    let first = &pixels[0..4];
    for i in 0..(w * h) as usize {
        assert_eq!(
            &pixels[i * 4..i * 4 + 4],
            first,
            "pixel {i} diverges from pixel 0"
        );
    }
}

#[test]
fn solid_corner_colors_roundtrip_closely() {
    // The decode-aware DC search must keep saturated gamut-corner solids
    // near-exact. An early version decoded solid
    // blue as (0, 58, 214).
    for &(r, g, b) in &[
        (0u8, 0u8, 255u8),
        (255, 0, 0),
        (0, 255, 0),
        (255, 255, 0),
        (255, 0, 255),
        (0, 255, 255),
    ] {
        let rgba = solid_image(8, 8, r, g, b, 255);
        let hash = ChromaHash::encode(8, 8, &rgba, Gamut::Srgb);
        let avg = hash.average_color();
        let err = (avg[0] as i32 - r as i32)
            .abs()
            .max((avg[1] as i32 - g as i32).abs())
            .max((avg[2] as i32 - b as i32).abs());
        // 8/255 per channel at a gamut corner is well under 1 ΔE00 in the
        // insensitive regions (green) and ~1 in the sensitive ones (blue).
        assert!(
            err <= 8,
            "solid ({r},{g},{b}) decoded as ({},{},{}) — max channel err {err}",
            avg[0],
            avg[1],
            avg[2]
        );
    }
}

#[test]
fn strip_capped_decode_is_not_blank() {
    // A past bug: a 1×100 red→blue strip decoded at max dims (1, 100)
    // rendered solid white (aliased cx=2 basis at a 1-px raster).
    let h = 100u32;
    let mut rgba = vec![0u8; (h * 4) as usize];
    for y in 0..h as usize {
        let t = y as f64 / 99.0;
        rgba[y * 4] = (255.0 * (1.0 - t)) as u8;
        rgba[y * 4 + 2] = (255.0 * t) as u8;
        rgba[y * 4 + 3] = 255;
    }
    let hash = ChromaHash::encode(1, h, &rgba, Gamut::Srgb);
    let (dw, dh, pixels) = hash.decode_capped(1, h);
    assert_eq!(dw, 1);
    assert!(dh > 1);

    // Red must dominate at the top and blue at the bottom.
    let top = &pixels[0..4];
    let bottom = &pixels[(dh as usize - 1) * 4..];
    assert!(
        top[0] > top[2] + 50,
        "top pixel should be red-dominant: {top:?}"
    );
    assert!(
        bottom[2] > bottom[0] + 50,
        "bottom pixel should be blue-dominant: {bottom:?}"
    );
}

#[test]
fn from_bytes_validates_end_to_end() {
    // from_bytes is the decodability check: it validates version, tier,
    // reserved bits, and exact length, failing early — and an Ok value always
    // decodes. (spec/test-vectors/unit-validate.json)
    let rgba = solid_image(4, 4, 128, 128, 128, 255);
    let bytes = ChromaHash::encode(4, 4, &rgba, Gamut::Srgb)
        .as_bytes()
        .to_vec();
    assert!(ChromaHash::from_bytes(&bytes).is_ok());

    for version in [0, FORMAT_VERSION + 1, 7] {
        let mut bad_version = bytes.clone();
        bad_version[0] = (bad_version[0] & !0b111) | version;
        assert_eq!(
            ChromaHash::from_bytes(&bad_version),
            Err(ChromaHashError::UnsupportedVersion),
            "version {version}"
        );
    }

    // Tier 0 is the same in version 0, so its older hashes still decode, and
    // to the same picture.
    let new = ChromaHash::encode_with_quality(4, 4, &rgba, Gamut::Srgb, COMPACT_TIER);
    let mut old = new.as_bytes().to_vec();
    old[0] &= !0b111;
    assert_eq!(ChromaHash::from_bytes(&old).unwrap().decode(), new.decode());

    // The first code that is still reserved. The codes are ordered by
    // quality, so `MAX_TIER + 1` is exactly that code.
    let mut bad_tier = bytes.clone();
    bad_tier[0] = (bad_tier[0] & !(0b111 << 3)) | ((MAX_TIER + 1) << 3);
    assert_eq!(
        ChromaHash::from_bytes(&bad_tier),
        Err(ChromaHashError::InvalidTier)
    );

    let mut reserved = bytes.clone();
    reserved[0] |= 1 << 7;
    assert_eq!(
        ChromaHash::from_bytes(&reserved),
        Err(ChromaHashError::ReservedBitSet)
    );

    let mut too_long = bytes.clone();
    too_long.push(0);
    assert_eq!(
        ChromaHash::from_bytes(&too_long),
        Err(ChromaHashError::LengthMismatch)
    );
    assert_eq!(ChromaHash::from_bytes(&[]), Err(ChromaHashError::TooShort));

    // A validated hash always decodes.
    let (w, h, px) = ChromaHash::from_bytes(&bytes).unwrap().decode();
    assert_eq!(px.len(), (w * h * 4) as usize);
}

#[test]
fn large_image_encode_decode() {
    let w = 200u32;
    let h = 150u32;
    let rgba = horizontal_gradient(w, h);
    let hash = ChromaHash::encode(w, h, &rgba, Gamut::Srgb);
    assert_eq!(hash.as_bytes().len(), 32);
    let (dw, dh, pixels) = hash.decode();
    assert!(dw > 0 && dh > 0);
    assert_eq!(pixels.len(), (dw * dh * 4) as usize);
}

#[test]
fn panorama_encode_decode() {
    let w = 200u32;
    let h = 50u32;
    let rgba = horizontal_gradient(w, h);
    let hash = ChromaHash::encode(w, h, &rgba, Gamut::Srgb);
    assert_eq!(hash.as_bytes().len(), 32);
    // Version 1, tier 1, opaque; aspect 4:1.
    assert_eq!(hash.as_bytes()[..2], [9, 191]);
    let (dw, dh, pixels) = hash.decode();
    assert!(dw > dh, "panorama output should be wider than tall");
    assert_eq!(pixels.len(), (dw * dh * 4) as usize);
}

#[test]
fn transparency_roundtrip() {
    let w = 8;
    let h = 8;
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    // Top half opaque red, bottom half transparent
    for y in 0..h {
        for x in 0..w {
            let idx = ((y * w + x) * 4) as usize;
            if y < h / 2 {
                rgba[idx] = 255;
                rgba[idx + 3] = 255;
            } else {
                rgba[idx + 3] = 0;
            }
        }
    }
    let hash = ChromaHash::encode(w, h, &rgba, Gamut::Srgb);
    let has_alpha = (hash.as_bytes()[0] >> 6) & 1 == 1;
    assert!(has_alpha, "should detect alpha");

    let (dw, dh, pixels) = hash.decode();
    assert!(dw > 0 && dh > 0);
    // Alpha values should vary
    let a_min = pixels.iter().skip(3).step_by(4).copied().min().unwrap();
    let a_max = pixels.iter().skip(3).step_by(4).copied().max().unwrap();
    assert!(a_max > a_min, "alpha should vary across decoded image");
}

#[test]
fn from_bytes_roundtrip() {
    let rgba = solid_image(4, 4, 128, 64, 32, 255);
    let hash = ChromaHash::encode(4, 4, &rgba, Gamut::Srgb);
    let hash2 = ChromaHash::from_bytes(hash.as_bytes()).unwrap();
    assert_eq!(hash, hash2);
}

#[test]
fn deterministic_encoding() {
    let rgba = horizontal_gradient(16, 16);
    let hash1 = ChromaHash::encode(16, 16, &rgba, Gamut::Srgb);
    let hash2 = ChromaHash::encode(16, 16, &rgba, Gamut::Srgb);
    assert_eq!(
        hash1.as_bytes(),
        hash2.as_bytes(),
        "encoding should be deterministic"
    );
}

#[test]
fn highfreq_roundtrip_golden() {
    // The spec vectors are smooth gradients with almost no high-frequency AC,
    // so this image pins the filter that drops frequencies a raster cannot
    // represent.
    let (w, h) = (16u32, 16u32);
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let i = ((y * w + x) * 4) as usize;
            rgba[i] = ((x * 37 + y * 101) % 256) as u8;
            rgba[i + 1] = ((x * 53) ^ (y * 191)) as u8;
            rgba[i + 2] = ((x * x + y * y * 3) % 256) as u8;
            rgba[i + 3] = 255;
        }
    }
    let hash = ChromaHash::encode(w, h, &rgba, Gamut::Srgb);
    #[rustfmt::skip]
    let expected_hash = [9, 128, 79, 97, 48, 16, 134, 0, 0, 5, 202, 84, 209, 4, 65, 206, 200, 164, 76, 88, 25, 128, 40, 84, 168, 117, 181, 221, 84, 169, 200, 76];
    assert_eq!(hash.as_bytes(), &expected_hash);

    // The decode below is of a fixed hash, so the encoder cannot move it.
    #[rustfmt::skip]
    let hash = ChromaHash::from_bytes(&[9, 128, 79, 97, 48, 16, 136, 0, 0, 77, 96, 21, 145, 64, 230, 140, 5, 136, 84, 204, 24, 16, 40, 33, 229, 201, 182, 235, 180, 18, 197, 40]).unwrap();

    let (dw, dh, px) = hash.decode();
    assert_eq!((dw, dh), (32, 32));
    let p = |i: usize| &px[i * 4..i * 4 + 4];
    assert_eq!(p(0), [72, 42, 0, 255]);
    assert_eq!(p(17), [158, 128, 88, 255]);
    assert_eq!(p(500), [153, 149, 170, 255]);
    assert_eq!(p(1000), [155, 154, 127, 255]);

    // Aggressive cap: coefficients with cx ≥ 4 or cy ≥ 4 must be dropped, not
    // kept — asserting the whole 4×4 pins the off-axis pixels where those
    // dropped bases are non-zero (so `||` can't degrade to `&&`).
    let (cw, ch, cpx) = hash.decode_capped(4, 4);
    assert_eq!((cw, ch), (4, 4));
    let expected: [[u8; 4]; 16] = [
        [125, 103, 0, 255],
        [151, 138, 77, 255],
        [151, 128, 107, 255],
        [139, 141, 152, 255],
        [142, 139, 100, 255],
        [136, 126, 144, 255],
        [146, 141, 157, 255],
        [155, 131, 149, 255],
        [139, 130, 178, 255],
        [153, 125, 142, 255],
        [151, 146, 144, 255],
        [127, 130, 172, 255],
        [145, 137, 140, 255],
        [141, 135, 104, 255],
        [135, 118, 120, 255],
        [143, 132, 168, 255],
    ];
    for (i, e) in expected.iter().enumerate() {
        assert_eq!(&cpx[i * 4..i * 4 + 4], e, "capped pixel {i}");
    }
}
