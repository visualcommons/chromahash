//! Writes the shared vectors from the reference implementation:
//! `cargo test --manifest-path rust/Cargo.toml -- --ignored generate_test_vectors`.

use std::collections::BTreeSet;
use std::fmt::Display;
use std::path::Path;

use super::images::*;
use crate::aspect::{decode_aspect, decode_output_size, encode_aspect};
use crate::bits::{read_bits, write_bits};
use crate::color::{gamma_rgb_to_oklab, linear_rgb_to_oklab, oklab_to_linear_srgb};
use crate::constants::{
    COMPACT_TIER, DEFAULT_TIER, Gamut, MU_C, MU_L, OutputGamut, TIER_BITS, VERSION_BITS, ac_layout,
};
use crate::math_utils::{cbrt_halley, cbrt_signed};
use crate::mulaw::MuLaw;
use crate::select::SelectionOrder;
use crate::{ChromaHash, MAX_TIER};

/// Write one file: an array with one case on each entry.
fn write(name: &str, cases: Vec<String>) {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../spec/test-vectors");
    let json = format!("[\n{}\n]\n", cases.join(",\n"));
    std::fs::write(dir.join(name), json).unwrap();
}

fn case(name: impl Display, input: impl Display, expected: impl Display) -> String {
    format!(
        "  {{\n    \"name\": \"{name}\",\n    \"input\": {input},\n    \"expected\": {expected}\n  }}"
    )
}

fn list<T: Display>(values: &[T]) -> String {
    let items: Vec<String> = values.iter().map(T::to_string).collect();
    format!("[{}]", items.join(","))
}

fn gamut_name(gamut: Gamut) -> &'static str {
    match gamut {
        Gamut::Srgb => "sRGB",
        Gamut::DisplayP3 => "Display P3",
        Gamut::AdobeRgb => "Adobe RGB",
        Gamut::Bt2020 => "BT.2020",
        Gamut::ProPhotoRgb => "ProPhoto RGB",
    }
}

#[test]
#[ignore = "writes the shared vectors"]
fn generate_test_vectors() {
    write("unit-color.json", color());
    write("unit-mulaw.json", mulaw());
    write("unit-selection.json", selection());
    write("unit-aspect.json", aspect());
    write("unit-bitpack.json", bitpack());
    write("unit-cbrt.json", cbrt());
    write("integration-encode.json", encode());
    write("integration-decode.json", decode());
    write("integration-decode-capped.json", decode_capped());
    write("integration-decode-to.json", decode_to());
    write("unit-validate.json", validate());
}

fn color() -> Vec<String> {
    let linear = [
        ("white_srgb", [1.0, 1.0, 1.0], Gamut::Srgb),
        ("black_srgb", [0.0, 0.0, 0.0], Gamut::Srgb),
        ("red_srgb", [1.0, 0.0, 0.0], Gamut::Srgb),
        ("green_srgb", [0.0, 1.0, 0.0], Gamut::Srgb),
        ("blue_srgb", [0.0, 0.0, 1.0], Gamut::Srgb),
        ("mid_gray_srgb", [0.5, 0.5, 0.5], Gamut::Srgb),
        ("red_p3", [1.0, 0.0, 0.0], Gamut::DisplayP3),
        ("red_adobe", [1.0, 0.0, 0.0], Gamut::AdobeRgb),
    ];
    let gamma = [
        ("gamma_red_srgb", [1.0, 0.0, 0.0], Gamut::Srgb),
        ("gamma_mid_srgb", [0.5, 0.5, 0.5], Gamut::Srgb),
    ];
    let linear = linear.map(|(name, rgb, gamut)| {
        let lab = linear_rgb_to_oklab(rgb, gamut);
        let input = format!(
            r#"{{ "linear_rgb": {}, "gamut": "{}" }}"#,
            list(&rgb),
            gamut_name(gamut)
        );
        let back = list(&oklab_to_linear_srgb(lab));
        case(
            name,
            input,
            format!(r#"{{ "oklab": {}, "roundtrip_srgb": {back} }}"#, list(&lab)),
        )
    });
    let gamma = gamma.map(|(name, rgb, gamut)| {
        let lab = gamma_rgb_to_oklab(rgb[0], rgb[1], rgb[2], gamut);
        let input = format!(
            r#"{{ "gamma_rgb": {}, "gamut": "{}" }}"#,
            list(&rgb),
            gamut_name(gamut)
        );
        case(name, input, format!(r#"{{ "oklab": {} }}"#, list(&lab)))
    });
    linear.into_iter().chain(gamma).collect()
}

/// Every level, for both µ values at every code width the format uses, and the
/// code nearest to values on both sides of zero and past the ends.
fn mulaw() -> Vec<String> {
    let values = [
        -1.2, -0.75, -0.5, -0.25, -0.05, -0.01, 0.0, 0.01, 0.05, 0.25, 0.5, 0.75, 1.2,
    ];
    let mut cases = Vec::new();
    for mu in [MU_L, MU_C] {
        for bits in [3u32, 4, 5] {
            let law = MuLaw::new(bits, mu);
            let levels: Vec<f64> = (0..1u32 << bits).map(|q| law.dequantize(q)).collect();
            cases.push(case(
                format!("mu={mu}_bits={bits}"),
                format!(r#"{{ "bits": {bits}, "mu": {mu} }}"#),
                format!(r#"{{ "levels": {} }}"#, list(&levels)),
            ));
            for scale in [1.0, 0.5] {
                for v in values {
                    let q = law.nearest(v, scale);
                    cases.push(case(
                        format!("mu={mu}_bits={bits}_scale={scale}_v={v}"),
                        format!(
                            r#"{{ "value": {v}, "scale": {scale}, "bits": {bits}, "mu": {mu} }}"#
                        ),
                        format!(r#"{{ "nearest": {q} }}"#),
                    ));
                }
            }
        }
    }
    cases
}

/// Every distinct `(W, H, K)` at the default tier. The top tier orders its
/// larger grid the same way, and the integration vectors reach it.
fn selection() -> Vec<String> {
    let counts: BTreeSet<usize> = [false, true]
        .map(|alpha| ac_layout(alpha, DEFAULT_TIER))
        .iter()
        .flat_map(|layout| [layout.l.count, layout.c.count, layout.alpha.count])
        .filter(|&k| k > 0)
        .collect();
    let mut seen = BTreeSet::new();
    let mut cases = Vec::new();
    for byte in 0u8..=255 {
        let (w, h) = decode_output_size(byte, DEFAULT_TIER);
        for &k in &counts {
            if seen.insert((w, h, k)) {
                let order = SelectionOrder::new(byte, DEFAULT_TIER, k);
                let pairs: Vec<String> = order
                    .take(k)
                    .iter()
                    .map(|(cx, cy)| format!("[{cx},{cy}]"))
                    .collect();
                cases.push(case(
                    format!("selection_w{w}h{h}_k{k}"),
                    format!(r#"{{ "aspect_byte": {byte}, "tier": {DEFAULT_TIER}, "k": {k} }}"#),
                    format!(r#"{{ "coeffs": {} }}"#, list(&pairs)),
                ));
            }
        }
    }
    cases
}

fn aspect() -> Vec<String> {
    let ratios = [
        (1, 1),
        (3, 2),
        (4, 3),
        (16, 9),
        (4, 1),
        (1, 4),
        (2, 1),
        (1, 2),
        (100, 25),
    ];
    let mut cases = Vec::new();
    for (w, h) in ratios {
        let byte = encode_aspect(w, h);
        let ratio = decode_aspect(byte);
        for tier in 0..=MAX_TIER {
            let (dw, dh) = decode_output_size(byte, tier);
            cases.push(case(
                format!("aspect_{w}:{h}_t{tier}"),
                format!(r#"{{ "width": {w}, "height": {h}, "tier": {tier} }}"#),
                format!(r#"{{ "byte": {byte}, "decoded_ratio": {ratio}, "output_width": {dw}, "output_height": {dh} }}"#),
            ));
        }
    }
    cases
}

fn bitpack() -> Vec<String> {
    let fields: [(usize, u32, u32); 15] = [
        (0, 4, 0xA),
        (0, 5, 0x1F),
        (0, 6, 0x3C),
        (0, 8, 0xAB),
        (3, 4, 0xB),
        (7, 5, 0x15),
        (6, 6, 0x2A),
        (6, 8, 0xCA),
        (48, 4, 0xF),
        (48, 5, 0x1A),
        (48, 6, 0x35),
        (53, 5, 0x0D),
        (183, 4, 0x7),
        (219, 4, 0xC),
        (47, 1, 1),
    ];
    let one = |(at, count, value)| {
        let mut buf = [0u8; 32];
        write_bits(&mut buf, at, count, value);
        case(
            format!("bits{count}_at_{at}"),
            format!(r#"{{ "bitpos": {at}, "count": {count}, "value": {value} }}"#),
            format!(r#"{{ "read_back": {} }}"#, read_bits(&buf, at, count)),
        )
    };
    fields.map(one).to_vec()
}

fn cbrt() -> Vec<String> {
    let values = [
        0.0, 1e-6, 0.001, 0.01, 0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 1.0, 1.5, 2.0, 2.5, 3.0, 8.0, 27.0,
        -0.001, -0.1, -0.5, -1.0, -8.0, -27.0,
    ];
    let one = |x: f64| {
        let halley = cbrt_halley(x);
        let ulps = halley.to_bits().abs_diff(cbrt_signed(x).to_bits()).min(2);
        let ulps = if x == 0.0 { 0 } else { ulps };
        format!(
            "  {{\n    \"name\": \"cbrt_{x}\",\n    \"input\": {x},\n    \"expected\": {halley},\n    \"max_ulp_error\": {ulps}\n  }}"
        )
    };
    values.map(one).to_vec()
}

type Image = (&'static str, u32, u32, Vec<u8>, Gamut);

fn solid(name: &'static str, size: u32, [r, g, b, a]: [u8; 4], gamut: Gamut) -> Image {
    (name, size, size, solid_image(size, size, r, g, b, a), gamut)
}

fn srgb(name: &'static str, w: u32, h: u32, draw: fn(u32, u32) -> Vec<u8>) -> Image {
    (name, w, h, draw(w, h), Gamut::Srgb)
}

fn encode() -> Vec<String> {
    let images = [
        solid("solid_gray_4x4", 4, [128, 128, 128, 255], Gamut::Srgb),
        solid("solid_red_4x4", 4, [255, 0, 0, 255], Gamut::Srgb),
        solid("solid_green_4x4", 4, [0, 255, 0, 255], Gamut::Srgb),
        solid("solid_blue_4x4", 4, [0, 0, 255, 255], Gamut::Srgb),
        solid("solid_white_4x4", 4, [255, 255, 255, 255], Gamut::Srgb),
        solid("solid_black_4x4", 4, [0, 0, 0, 255], Gamut::Srgb),
        srgb("gradient_16x16", 16, 16, gradient_image),
        srgb("gradient_8x4", 8, 4, gradient_image),
        srgb("gradient_4x8", 4, 8, gradient_image),
        srgb("checkerboard_alpha_8x8", 8, 8, checkerboard_alpha),
        solid("solid_1x1", 1, [200, 100, 50, 255], Gamut::Srgb),
        solid("solid_p3_4x4", 4, [200, 100, 50, 255], Gamut::DisplayP3),
        solid(
            "solid_prophoto_4x4",
            4,
            [220, 50, 30, 255],
            Gamut::ProPhotoRgb,
        ),
        srgb("gradient_200x150", 200, 150, gradient_image),
        srgb("gradient_200x50", 200, 50, gradient_image),
        // One pixel wide or tall: no frequency along that axis may carry anything.
        srgb("strip_1x100", 1, 100, strip_gradient),
        srgb("strip_100x1", 100, 1, strip_gradient),
        // 16:1, where the aspect byte clamps.
        srgb("gradient_320x20", 320, 20, gradient_image),
        solid("solid_adobe_4x4", 4, [200, 100, 50, 255], Gamut::AdobeRgb),
        solid("solid_bt2020_4x4", 4, [200, 100, 50, 255], Gamut::Bt2020),
        // Past both chroma limits, so both DC codes clamp.
        solid(
            "solid_out_of_gamut_4x4",
            4,
            [0, 0, 255, 255],
            Gamut::ProPhotoRgb,
        ),
        // No opaque pixel to average, so the mean falls back to black.
        solid("transparent_4x4", 4, [0, 0, 0, 0], Gamut::Srgb),
        // Alpha that is flat but not opaque.
        solid("uniform_alpha_8x8", 8, [200, 60, 40, 128], Gamut::Srgb),
    ];
    // The top tier is pinned on small sources only, to keep the file small.
    let at_top_tier = [
        "gradient_16x16",
        "gradient_8x4",
        "checkerboard_alpha_8x8",
        "solid_red_4x4",
    ];
    let mut cases = Vec::new();
    for (name, w, h, rgba, gamut) in &images {
        let mut tiers = vec![COMPACT_TIER, DEFAULT_TIER];
        if at_top_tier.contains(name) {
            tiers.push(MAX_TIER);
        }
        for tier in tiers {
            let hash = ChromaHash::encode_with_quality(*w, *h, rgba, *gamut, tier);
            cases.push(case(
                format!("{name}_t{tier}"),
                format!(
                    r#"{{ "width": {w}, "height": {h}, "gamut": "{}", "tier": {tier}, "rgba": {} }}"#,
                    gamut_name(*gamut),
                    list(rgba),
                ),
                format!(
                    r#"{{ "hash": {}, "average_color": {} }}"#,
                    list(hash.as_bytes()),
                    list(&hash.average_color()),
                ),
            ));
        }
    }
    cases
}

fn rendered((w, h, rgba): (u32, u32, Vec<u8>)) -> String {
    format!(
        r#"{{ "width": {w}, "height": {h}, "rgba": {} }}"#,
        list(&rgba)
    )
}

fn decode() -> Vec<String> {
    let images = [
        (
            solid("solid_gray_4x4", 4, [128, 128, 128, 255], Gamut::Srgb),
            DEFAULT_TIER,
        ),
        (
            solid("solid_red_4x4", 4, [255, 0, 0, 255], Gamut::Srgb),
            DEFAULT_TIER,
        ),
        (srgb("gradient_16x16", 16, 16, gradient_image), DEFAULT_TIER),
        (
            srgb("checkerboard_alpha_8x8", 8, 8, checkerboard_alpha),
            DEFAULT_TIER,
        ),
        (
            srgb("gradient_200x50", 200, 50, gradient_image),
            DEFAULT_TIER,
        ),
        (
            solid("solid_blue_4x4_decode", 4, [0, 0, 255, 255], Gamut::Srgb),
            DEFAULT_TIER,
        ),
        (
            srgb("strip_1x100_decode", 1, 100, strip_gradient),
            DEFAULT_TIER,
        ),
        (
            srgb("alpha_ramp_64x4_t0_decode", 64, 4, alpha_ramp),
            COMPACT_TIER,
        ),
        // Wide sources, so the top tier's raster stays small.
        (
            srgb("strip_100x1_t2_decode", 100, 1, strip_gradient),
            MAX_TIER,
        ),
        (
            srgb("alpha_ramp_64x4_t2_decode", 64, 4, alpha_ramp),
            MAX_TIER,
        ),
        (
            solid("transparent_4x4_decode", 4, [0, 0, 0, 0], Gamut::Srgb),
            DEFAULT_TIER,
        ),
        (
            solid(
                "uniform_alpha_8x8_decode",
                8,
                [200, 60, 40, 128],
                Gamut::Srgb,
            ),
            DEFAULT_TIER,
        ),
    ];
    let one = |((name, w, h, rgba, gamut), tier): (Image, u8)| {
        let hash = ChromaHash::encode_with_quality(w, h, &rgba, gamut, tier);
        let input = format!(r#"{{ "hash": {} }}"#, list(hash.as_bytes()));
        case(name, input, rendered(hash.decode()))
    };
    images.into_iter().map(one).collect()
}

/// Renders below the natural size, which drop the frequencies they cannot show,
/// and one cap above it, which changes nothing.
fn decode_capped() -> Vec<String> {
    let images = [
        (srgb("strip_1x100", 1, 100, strip_gradient), 0, (1, 100)),
        (srgb("strip_100x1", 100, 1, strip_gradient), 0, (100, 1)),
        (
            solid("solid_1x1", 1, [200, 100, 50, 255], Gamut::Srgb),
            0,
            (1, 1),
        ),
        (srgb("gradient_16x16", 16, 16, gradient_image), 0, (8, 8)),
        (srgb("gradient_200x50", 200, 50, gradient_image), 0, (16, 4)),
        (srgb("gradient_16x16", 16, 16, gradient_image), 0, (64, 64)),
        (
            srgb("gradient_16x16_t2", 16, 16, gradient_image),
            2,
            (16, 16),
        ),
        (
            srgb("checkerboard_alpha_8x8_t1", 8, 8, checkerboard_alpha),
            1,
            (16, 16),
        ),
        (
            srgb("gradient_200x50_t2", 200, 50, gradient_image),
            2,
            (16, 4),
        ),
        (srgb("alpha_ramp_64x4_t2", 64, 4, alpha_ramp), 2, (16, 3)),
    ];
    let one = |((name, w, h, rgba, gamut), tier, (max_w, max_h)): (Image, u8, (u32, u32))| {
        let hash = ChromaHash::encode_with_quality(w, h, &rgba, gamut, tier);
        let bytes = list(hash.as_bytes());
        case(
            format!("{name}_capped_{max_w}x{max_h}"),
            format!(r#"{{ "hash": {bytes}, "max_width": {max_w}, "max_height": {max_h} }}"#),
            rendered(hash.decode_capped(max_w, max_h)),
        )
    };
    images.into_iter().map(one).collect()
}

/// Renders into the wide output gamuts, of colours that sRGB would clip. Each
/// tier, opaque and with alpha, at the natural size and at a smaller one, which
/// the input then names. Wide sources keep the rasters small.
fn decode_to() -> Vec<String> {
    let outputs = [
        (OutputGamut::DisplayP3, Gamut::DisplayP3),
        (OutputGamut::AdobeRgb, Gamut::AdobeRgb),
    ];
    let images = [
        ("vivid_ramp", vivid_ramp as fn(u32, u32) -> Vec<u8>),
        ("alpha_ramp", alpha_ramp),
    ];
    let mut cases = Vec::new();
    for (output, source) in outputs {
        for (image, draw) in images {
            for tier in 0..=MAX_TIER {
                let rgba = draw(64, 4);
                let hash = ChromaHash::encode_with_quality(64, 4, &rgba, source, tier);
                let bytes = list(hash.as_bytes());
                let gamut = gamut_name(source);
                let (_, _, plain) = hash.decode();
                for cap in [None, Some((16, 3))] {
                    let (size, limits, decoded) = match cap {
                        None => ("natural".into(), String::new(), hash.decode_to(output)),
                        Some((w, h)) => (
                            format!("{w}x{h}"),
                            format!(r#", "max_width": {w}, "max_height": {h}"#),
                            hash.decode_capped_to(w, h, output),
                        ),
                    };
                    assert_ne!(decoded.2, plain, "sRGB must not pass for {gamut}");
                    cases.push(case(
                        format!("{image}_t{tier}_{gamut}_{size}"),
                        format!(r#"{{ "hash": {bytes}, "output": "{gamut}"{limits} }}"#),
                        rendered(decoded),
                    ));
                }
            }
        }
    }
    cases
}

/// What `from_bytes` says about valid and broken hashes: `ok`, or the name of
/// the error.
fn validate() -> Vec<String> {
    let gray = solid_image(4, 4, 128, 128, 128, 255);
    let clear = solid_image(4, 4, 200, 60, 40, 128);
    let at = |rgba: &[u8], tier: u8| {
        ChromaHash::encode_with_quality(4, 4, rgba, Gamut::Srgb, tier)
            .as_bytes()
            .to_vec()
    };
    let base = at(&gray, DEFAULT_TIER);
    let with_byte_0 = |edit: fn(u8) -> u8| {
        let mut bytes = base.clone();
        bytes[0] = edit(bytes[0]);
        bytes
    };
    let mut too_long = base.clone();
    too_long.push(0);
    let inputs = [
        ("valid_default", base.clone()),
        ("valid_default_alpha", at(&clear, DEFAULT_TIER)),
        ("valid_compact", at(&gray, COMPACT_TIER)),
        ("valid_compact_alpha", at(&clear, COMPACT_TIER)),
        ("valid_top", at(&gray, MAX_TIER)),
        ("valid_top_alpha", at(&clear, MAX_TIER)),
        ("valid_compact_version_0", {
            let mut bytes = at(&gray, COMPACT_TIER);
            bytes[0] &= !7;
            bytes
        }),
        ("empty", Vec::new()),
        ("tiny", base[..3].to_vec()),
        ("truncated_by_one", base[..base.len() - 1].to_vec()),
        ("one_byte_too_long", too_long),
        ("version_0", with_byte_0(|b| b & !7)),
        ("version_2", with_byte_0(|b| b & !7 | 2)),
        ("version_7", with_byte_0(|b| b | 7)),
        (
            "first_reserved_tier",
            with_byte_0(|b| (b & !TIER_MASK) | ((MAX_TIER + 1) << VERSION_BITS)),
        ),
        ("last_reserved_tier", with_byte_0(|b| b | TIER_MASK)),
        ("reserved_bit_set", with_byte_0(|b| b | 0x80)),
    ];
    let one = |(name, bytes): (&str, Vec<u8>)| {
        let result = match ChromaHash::from_bytes(&bytes) {
            Ok(_) => "ok".to_string(),
            Err(e) => format!("{e:?}"),
        };
        let input = format!(r#"{{ "bytes": {} }}"#, list(&bytes));
        case(name, input, format!(r#"{{ "result": "{result}" }}"#))
    };
    inputs.into_iter().map(one).collect()
}

const TIER_MASK: u8 = ((1 << TIER_BITS) - 1) << VERSION_BITS;
