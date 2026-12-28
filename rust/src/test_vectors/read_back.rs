//! Reads the unit vectors back, so a regeneration that moves one fails here.
//! `spec/validate.py` checks the aspect and selection files independently, but
//! runs under `mise run validate:spec` and not under `cargo test`.
//!
//! Behind `spec-vectors` because cargo-mutants builds this crate without the
//! sibling `spec/` directory.

use serde_json::Value;

use crate::aspect::{decode_aspect, decode_output_size, encode_aspect};
use crate::bits::{read_bits, write_bits};
use crate::color::{gamma_rgb_to_oklab, linear_rgb_to_oklab, oklab_to_linear_srgb};
use crate::constants::Gamut;
use crate::math_utils::{cbrt_halley, cbrt_signed};
use crate::mulaw::{MuLaw, mu_compress, mu_expand};
use crate::select::SelectionOrder;

macro_rules! vectors {
    ($name:literal) => {{
        let raw = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../spec/test-vectors/",
            $name
        ));
        let parsed: Value = serde_json::from_str(raw)
            .unwrap_or_else(|e| panic!("{} is not valid JSON: {e}", $name));
        let cases = parsed
            .as_array()
            .unwrap_or_else(|| panic!("{} should be a JSON array", $name))
            .clone();
        assert!(!cases.is_empty(), "{} is empty", $name);
        cases
    }};
}

fn f64_at(v: &Value) -> f64 {
    v.as_f64().expect("expected a JSON number")
}

/// Bit fields must round-trip at every position and width the format
/// uses, including the ones that straddle a byte boundary.
///
/// Every vector has `read_back == value`, so replaying them alone would
/// only assert `read(write(x)) == x` — true of any self-consistent pair
/// of functions, including one that packed bits in the wrong order.
/// The *placement* is asserted separately below, against the byte
/// layout the format defines.
#[test]
fn unit_bitpack_vectors() {
    let cases = vectors!("unit-bitpack.json");
    for case in &cases {
        let name = case["name"].as_str().unwrap_or("<unnamed>");
        let pos = case["input"]["bitpos"].as_u64().expect("bitpos") as usize;
        let count = case["input"]["count"].as_u64().expect("count") as u32;
        let value = case["input"]["value"].as_u64().expect("value") as u32;
        let expected = case["expected"]["read_back"].as_u64().expect("read_back") as u32;

        let mut buf = [0u8; 32];
        write_bits(&mut buf, pos, count, value);
        assert_eq!(read_bits(&buf, pos, count), expected, "{name}");

        // The written bits must land where the *spec* says, not merely
        // where `read_bits` looks for them. §12.6 is explicit: bit `i`
        // of the value goes to bit `(bitpos + i) % 8` of byte
        // `(bitpos + i) / 8` — LSB-first within each byte. This is
        // transcribed from the spec pseudocode, deliberately not from
        // `bits.rs`, so it is a second opinion rather than an echo.
        let mut expected_buf = [0u8; 32];
        for i in 0..count as usize {
            if (value >> i) & 1 == 1 {
                expected_buf[(pos + i) / 8] |= 1 << ((pos + i) % 8);
            }
        }
        assert_eq!(buf, expected_buf, "{name}: byte layout");
    }
}

/// The Halley cube root is the hot path in the Oklab transform. The
/// vectors carry the ULP distance to the reference at generation time;
/// reproduce the value exactly and stay within that distance.
#[test]
fn unit_cbrt_vectors() {
    let cases = vectors!("unit-cbrt.json");
    for case in &cases {
        let name = case["name"].as_str().unwrap_or("<unnamed>");
        let x = f64_at(&case["input"]);
        let expected = f64_at(&case["expected"]);
        let max_ulp = case["max_ulp_error"].as_u64().expect("max_ulp_error");

        let got = cbrt_halley(x);
        assert_eq!(
            got.to_bits(),
            expected.to_bits(),
            "{name}: cbrt_halley({x})"
        );

        let reference = cbrt_signed(x);
        if x != 0.0 && got.is_sign_negative() == reference.is_sign_negative() {
            assert!(
                got.to_bits().abs_diff(reference.to_bits()) <= max_ulp.max(1),
                "{name}: {got} is more than {max_ulp} ULP from {reference}"
            );
        }
    }
}

/// The Oklab transform and its inverse, per gamut. Bit-exact: these are
/// the numbers every other implementation must reproduce.
#[test]
fn unit_color_vectors() {
    let cases = vectors!("unit-color.json");
    for case in &cases {
        let name = case["name"].as_str().unwrap_or("<unnamed>");
        let gamut = match case["input"]["gamut"].as_str().expect("gamut") {
            "sRGB" => Gamut::Srgb,
            "Display P3" => Gamut::DisplayP3,
            "Adobe RGB" => Gamut::AdobeRgb,
            "BT.2020" => Gamut::Bt2020,
            "ProPhoto RGB" => Gamut::ProPhotoRgb,
            other => panic!("{name}: unknown gamut {other:?}"),
        };
        let triple = |v: &Value| -> [f64; 3] {
            let a = v.as_array().expect("expected a 3-element array");
            [f64_at(&a[0]), f64_at(&a[1]), f64_at(&a[2])]
        };

        let lab = if let Some(linear) = case["input"].get("linear_rgb") {
            linear_rgb_to_oklab(triple(linear), gamut)
        } else {
            let rgb = triple(&case["input"]["gamma_rgb"]);
            gamma_rgb_to_oklab(rgb[0], rgb[1], rgb[2], gamut)
        };
        let expected_lab = triple(&case["expected"]["oklab"]);
        for c in 0..3 {
            assert_eq!(
                lab[c].to_bits(),
                expected_lab[c].to_bits(),
                "{name}: oklab[{c}]"
            );
        }

        if let Some(rt) = case["expected"].get("roundtrip_srgb") {
            let got = oklab_to_linear_srgb(lab);
            let expected_rt = triple(rt);
            for c in 0..3 {
                assert_eq!(
                    got[c].to_bits(),
                    expected_rt[c].to_bits(),
                    "{name}: roundtrip_srgb[{c}]"
                );
            }
        }
    }
}

/// The µ-law companding quantizer, at both µ values the format uses and
/// every bit width — including the never-written top code, which must
/// clamp rather than run off the end of the level table.
#[test]
fn unit_mulaw_vectors() {
    let cases = vectors!("unit-mulaw.json");
    for case in &cases {
        let name = case["name"].as_str().unwrap_or("<unnamed>");
        let input = &case["input"];
        let expected = &case["expected"];
        let bits = input["bits"].as_u64().expect("bits") as u32;
        let mu = f64_at(&input["mu"]);
        let law = MuLaw::new(bits, mu);

        // Top-code cases carry only an index; value cases carry the rest.
        if let Some(index) = input.get("index") {
            let i = index.as_u64().expect("index") as u32;
            assert_eq!(
                law.dequantize(i).to_bits(),
                f64_at(&expected["dequantized"]).to_bits(),
                "{name}: dequantize"
            );
            continue;
        }

        let v = f64_at(&input["value"]);
        assert_eq!(
            mu_compress(v, mu).to_bits(),
            f64_at(&expected["compressed"]).to_bits(),
            "{name}: compress"
        );
        assert_eq!(
            mu_expand(mu_compress(v, mu), mu).to_bits(),
            f64_at(&expected["expanded"]).to_bits(),
            "{name}: expand"
        );
        assert_eq!(
            law.quantize(v) as u64,
            expected["quantized"].as_u64().expect("quantized"),
            "{name}: quantize"
        );
        assert_eq!(
            law.dequantize(law.quantize(v)).to_bits(),
            f64_at(&expected["dequantized"]).to_bits(),
            "{name}: dequantize"
        );
    }
}

/// Aspect encode/decode and the derived render size, over every distinct
/// `(ratio, tier)` the format produces.
///
/// `decoded_ratio` is compared bit-exactly: it is an `f64` written at
/// shortest-round-trip precision, and the whole point of pinning it is
/// that a decoder reconstructing the ratio one ULP differently would
/// pick a different render size at some aspect byte.
#[test]
fn unit_aspect_vectors() {
    let cases = vectors!("unit-aspect.json");
    for case in &cases {
        let name = case["name"].as_str().unwrap_or("<unnamed>");
        let width = case["input"]["width"].as_u64().expect("width") as u32;
        let height = case["input"]["height"].as_u64().expect("height") as u32;
        let tier = case["input"]["tier"].as_u64().expect("tier") as u8;

        let byte = encode_aspect(width, height);
        assert_eq!(
            u64::from(byte),
            case["expected"]["byte"].as_u64().expect("byte"),
            "{name}: aspect byte"
        );

        let ratio = decode_aspect(byte);
        assert_eq!(
            ratio.to_bits(),
            f64_at(&case["expected"]["decoded_ratio"]).to_bits(),
            "{name}: decoded ratio (bit-exact)"
        );

        let (ow, oh) = decode_output_size(byte, tier);
        assert_eq!(
            u64::from(ow),
            case["expected"]["output_width"]
                .as_u64()
                .expect("output_width"),
            "{name}: output width"
        );
        assert_eq!(
            u64::from(oh),
            case["expected"]["output_height"]
                .as_u64()
                .expect("output_height"),
            "{name}: output height"
        );
    }
}

/// The selection order over every distinct `(W, H, K)` the format reaches. This
/// pins the integer key and not only the sort: two implementations can agree on
/// most inputs and differ on the ties the key resolves.
#[test]
fn unit_selection_vectors() {
    let cases = vectors!("unit-selection.json");
    for case in &cases {
        let name = case["name"].as_str().unwrap_or("<unnamed>");
        let input = |key: &str| case["input"][key].as_u64().expect("input") as usize;
        let k = input("k");
        let order = SelectionOrder::new(input("aspect_byte") as u8, input("tier") as u8, k);
        let expected: Vec<(usize, usize)> = case["expected"]["coeffs"]
            .as_array()
            .expect("coeffs")
            .iter()
            .map(|p| {
                let at = |i: usize| p[i].as_u64().expect("frequency") as usize;
                (at(0), at(1))
            })
            .collect();
        assert_eq!(order.take(k), expected, "{name}");
    }
}
