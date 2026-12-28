use super::*;
use crate::ChromaHash;

fn assert_uniform(rgba: &[u8], px: [u8; 4]) {
    for (i, chunk) in rgba.chunks_exact(4).enumerate() {
        assert_eq!(chunk, px, "pixel {i} diverges from {px:?}");
    }
}

fn solid(w: u32, h: u32, r: u8, g: u8, b: u8, a: u8) -> Vec<u8> {
    let mut rgba = vec![0u8; (w * h * 4) as usize];
    for px in rgba.chunks_exact_mut(4) {
        px.copy_from_slice(&[r, g, b, a]);
    }
    rgba
}

// Literal hashes, so that a change to the encoder cannot move these tests.
#[rustfmt::skip]
const UNIFORM_ALPHA: [u8; 32] = [73, 128, 71, 174, 20, 0, 0, 132, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109, 219, 182, 13];
#[rustfmt::skip]
const ALPHA_RAMP: [u8; 32] = [73, 128, 71, 174, 20, 0, 192, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 187, 109, 219, 134, 109, 219, 166, 109, 219, 182, 109, 219, 182, 13];
#[rustfmt::skip]
const WIDE_GRADIENT: [u8; 32] = [9, 191, 197, 230, 141, 80, 173, 180, 69, 6, 217, 25, 222, 29, 99, 222, 221, 221, 221, 221, 29, 182, 142, 219, 182, 109, 18, 135, 105, 219, 182, 109];
#[rustfmt::skip]
const SQUARE_GRADIENT: [u8; 32] = [9, 128, 198, 230, 205, 96, 175, 140, 44, 103, 221, 217, 221, 29, 38, 222, 221, 221, 221, 221, 93, 65, 109, 219, 182, 109, 131, 52, 110, 219, 182, 109];
#[rustfmt::skip]
const STRIP: [u8; 32] = [9, 0, 59, 171, 203, 241, 242, 234, 225, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 221, 157, 197, 109, 219, 182, 109, 243, 182, 109, 219, 182, 109];

fn hash(bytes: &[u8]) -> ChromaHash {
    ChromaHash::from_bytes(bytes).unwrap()
}

#[test]
fn gamma_tables_match_their_curves() {
    for (gamut, curve) in [
        (Gamut::Srgb, crate::transfer::srgb_gamma as fn(f64) -> f64),
        (Gamut::DisplayP3, crate::transfer::srgb_gamma),
        (Gamut::AdobeRgb, crate::transfer::adobe_rgb_gamma),
        (Gamut::Bt2020, crate::transfer::srgb_gamma),
        (Gamut::ProPhotoRgb, crate::transfer::srgb_gamma),
    ] {
        let table = GammaTable::shared(gamut);
        for i in 0..4096 {
            let linear = i as f64 / 4095.0;
            let want = round_half_away_from_zero(clamp01(curve(linear)) * 255.0) as u8;
            assert_eq!(table.encode(linear), want, "{gamut:?} step {i}");
        }
    }
}

#[test]
fn decode_output_gamut_changes_wide_gamut_color() {
    // A saturated Display P3 green sits outside the sRGB gamut. Rendering it
    // to sRGB clips it; rendering it to P3 keeps the saturated color, so the
    // two outputs must differ. The sRGB output must also equal plain decode.
    let rgba = [0u8, 200, 80, 255].repeat(16);
    let hash = ChromaHash::encode(4, 4, &rgba, Gamut::DisplayP3);
    let (_, _, srgb) = hash.decode_to(Gamut::Srgb);
    let (_, _, p3) = hash.decode_to(Gamut::DisplayP3);
    let (_, _, default) = hash.decode();
    assert_eq!(srgb, default, "decode_to(Srgb) must equal decode()");
    assert_ne!(srgb, p3, "P3 output must differ from clipped sRGB output");
    // Bt2020/ProPhoto are not display-output gamuts → fall back to sRGB.
    let (_, _, bt) = hash.decode_to(Gamut::Bt2020);
    assert_eq!(bt, srgb, "Bt2020 output falls back to sRGB");
}

#[test]
fn decode_golden_solids() {
    // A solid encodes to all-zero AC, so it decodes to a uniform field — pins
    // the header unpack, the DC dequantize, and the gamut clamp. average_color
    // on opaque hashes must report alpha 255 (the header-only DC path).
    let gray = ChromaHash::encode(4, 4, &solid(4, 4, 128, 128, 128, 255), Gamut::Srgb);
    let (w, h, rgba) = gray.decode();
    assert_eq!((w, h), (32, 32));
    assert_uniform(&rgba, [128, 128, 128, 255]);
    assert_eq!(gray.average_color(), [128, 128, 128, 255]);

    let blue = ChromaHash::encode(4, 4, &solid(4, 4, 0, 0, 255, 255), Gamut::Srgb);
    let (w, h, rgba) = blue.decode();
    assert_eq!((w, h), (32, 32));
    assert_uniform(&rgba, [0, 0, 255, 255]);
    assert_eq!(blue.average_color(), [0, 0, 255, 255]);
}

#[test]
fn decode_golden_alpha() {
    // Alpha hash: the alpha DC/scale + alpha AC must be read at the right bit
    // offsets, and `average_color` must report the sub-255 alpha — pins the
    // alpha-DC read in both the full render and the header-only path.
    let hash = hash(&UNIFORM_ALPHA);
    let (w, h, rgba) = hash.decode();
    assert_eq!((w, h), (32, 32));
    assert_uniform(&rgba, [200, 59, 38, 132]);
    assert_eq!(hash.average_color(), [200, 59, 38, 132]);
}

#[test]
fn decode_golden_gradient() {
    // A non-flat field exercises the AC read loops and the separable IDCT at
    // every pixel. gradient_200x50 → 32×8.
    let hash = hash(&WIDE_GRADIENT);
    // Version 1, tier 1, opaque; aspect 4:1.
    assert_eq!(hash.as_bytes()[..2], [9, 191]);
    let (w, h, rgba) = hash.decode();
    assert_eq!((w, h), (32, 8));
    let px = |i: usize| &rgba[i * 4..i * 4 + 4];
    assert_eq!(px(0), [39, 28, 225, 255]);
    assert_eq!(px(31), [238, 51, 221, 255]);
    assert_eq!(px(128), [20, 134, 120, 255]);
    assert_eq!(px(255), [249, 56, 3, 255]);
}

#[test]
fn decode_golden_gradient_16x16() {
    // A 32×32 render reaches the high-frequency coefficients the 32×8 case
    // drops. (integration-decode.json)
    let hash = hash(&SQUARE_GRADIENT);
    let (w, h, rgba) = hash.decode();
    assert_eq!((w, h), (32, 32));
    let px = |i: usize| &rgba[i * 4..i * 4 + 4];
    assert_eq!(px(0), [42, 42, 247, 255]);
    assert_eq!(px(16), [133, 15, 248, 255]);
    assert_eq!(px(400), [129, 52, 166, 255]);
    assert_eq!(px(600), [202, 16, 101, 255]);
    assert_eq!(px(1000), [61, 186, 0, 255]);
}

#[test]
fn decode_alpha_gradient_varies() {
    // Decoded alpha must ramp across the row — pins the alpha AC bit offsets
    // and scale, which a uniform-alpha vector (checkerboard) can't reach.
    let hash = hash(&ALPHA_RAMP);
    let (w, h, rgba) = hash.decode();
    assert_eq!((w, h), (32, 32));
    let px = |i: usize| &rgba[i * 4..i * 4 + 4];
    // First row: alpha climbs left→right; RGB stays put.
    assert_eq!(px(0), [200, 59, 38, 0]);
    assert_eq!(px(16), [200, 59, 38, 126]);
    assert_eq!(px(31), [200, 59, 38, 255]);
    assert_eq!(px(1023), [200, 59, 38, 255]);
}

#[test]
fn decode_capped_golden() {
    // Capping renders at a coarser raster — pins decode_capped's size math and
    // the frequency filter that drops coefficients with cx ≥ w or cy ≥ h.
    // Sampling along the strip (not just pixel 0) makes that filter observable.
    let strip = hash(&STRIP);
    let (w, h, rgba) = strip.decode_capped(1, 100);
    assert_eq!((w, h), (1, 32));
    let px = |i: usize| &rgba[i * 4..i * 4 + 4];
    assert_eq!(px(0), [250, 0, 36, 255]);
    assert_eq!(px(8), [183, 10, 68, 255]);
    assert_eq!(px(16), [118, 30, 131, 255]);
    assert_eq!(px(24), [63, 0, 197, 255]);
    assert_eq!(px(31), [5, 23, 245, 255]);

    let grad = hash(&SQUARE_GRADIENT);
    let (w, h, rgba) = grad.decode_capped(8, 8);
    assert_eq!((w, h), (8, 8));
    assert_eq!(&rgba[0..4], [43, 40, 242, 255]);
}

#[test]
fn each_axis_is_capped_alone() {
    let hash = hash(&SQUARE_GRADIENT);
    let size = |max_w, max_h| {
        let (w, h, rgba) = hash.decode_capped(max_w, max_h);
        assert_eq!(rgba.len(), (w * h * 4) as usize);
        (w, h)
    };
    assert_eq!(size(5, 99), (5, 32));
    assert_eq!(size(99, 5), (32, 5));
    assert_eq!(size(99, 99), (32, 32));
}
