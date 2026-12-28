use super::*;
use crate::constants::{DEFAULT_TIER, MAX_TIER, PREFIX_BITS};

#[test]
fn every_field_survives_a_round_trip() {
    let header = Header {
        tier: MAX_TIER,
        has_alpha: true,
        aspect: 201,
        dc: [101, 7, 127],
        scale: [61, 2, 29],
    };
    let mut hash = [0u8; 8];
    let mut out = header.write(&mut hash);
    assert_eq!(out.position(), PREFIX_BITS as usize);
    out.put(4, 0b1011);
    let (read, mut rest) = Header::read(&hash);
    assert_eq!(read, header);
    assert_eq!(
        rest.take(4),
        0b1011,
        "the reader stands right after the header"
    );
}

/// Byte 0 field by field: version in bits 0..3, tier in 3..6, alpha in 6.
#[test]
fn byte_0_is_the_descriptor() {
    for (tier, has_alpha, want) in [
        (0, false, 0),
        (DEFAULT_TIER, false, 8),
        (MAX_TIER, true, 80),
    ] {
        let mut hash = [0u8; 8];
        let (aspect, dc, scale) = (0, [0; 3], [0; 3]);
        let header = Header {
            tier,
            has_alpha,
            aspect,
            dc,
            scale,
        };
        header.write(&mut hash);
        assert_eq!(
            hash[0],
            FORMAT_VERSION | want,
            "tier {tier} alpha {has_alpha}"
        );
    }
}

#[test]
fn unit_codes_round_and_clamp() {
    assert_eq!(unit_code(0.5, 6), 32, "31.5 rounds up");
    assert_eq!(
        [-1.0, 0.0, 1.0, 1.8].map(|v| unit_code(v, 6)),
        [0, 0, 63, 63]
    );
    assert_eq!(unit_code(0.8, 5), 25);
    assert_eq!(scale_value(32, 6, 0.5), 32.0 / 63.0 * 0.5);
    assert_eq!(
        (scale_value(63, 6, 0.5), scale_value(0, 6, 0.5)),
        (0.5, 0.0)
    );
}

#[test]
fn chroma_codes_are_centred_on_64() {
    let codes = [-9.0, -0.35, 0.0, 0.35, 9.0].map(|v| chroma_dc_code(v, 0.35));
    assert_eq!(codes, [1, 1, 64, 127, 127]);
    assert_eq!(dc_values([127, 1, 127]), [1.0, -MAX_CHROMA_A, MAX_CHROMA_B]);
    assert_eq!(dc_values([0, 64, 64]), [0.0, 0.0, 0.0]);
}

#[test]
fn each_scale_uses_its_own_range() {
    let header = Header {
        tier: 1,
        has_alpha: false,
        aspect: 128,
        dc: [0; 3],
        scale: [63, 63, 31],
    };
    assert_eq!(header.scales(), [MAX_L_SCALE, MAX_C_SCALE, MAX_C_SCALE]);
}
