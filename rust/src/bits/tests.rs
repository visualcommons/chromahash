use super::*;

#[test]
fn roundtrip_basic() {
    let mut buf = [0u8; 4];
    write_bits(&mut buf, 0, 8, 0xAB);
    assert_eq!(read_bits(&buf, 0, 8), 0xAB);
}

#[test]
fn roundtrip_at_offset() {
    let mut buf = [0u8; 4];
    write_bits(&mut buf, 3, 5, 0x1F);
    assert_eq!(read_bits(&buf, 3, 5), 0x1F);
}

#[test]
fn cross_byte_boundary() {
    let mut buf = [0u8; 4];
    write_bits(&mut buf, 6, 8, 0xCA);
    assert_eq!(read_bits(&buf, 6, 8), 0xCA);
}

#[test]
fn multiple_fields() {
    let mut buf = [0u8; 8];
    write_bits(&mut buf, 0, 7, 100);
    write_bits(&mut buf, 7, 7, 64);
    write_bits(&mut buf, 14, 7, 80);
    write_bits(&mut buf, 21, 6, 33);
    write_bits(&mut buf, 27, 6, 20);
    write_bits(&mut buf, 33, 5, 15);
    write_bits(&mut buf, 38, 8, 128);
    write_bits(&mut buf, 46, 1, 1);
    write_bits(&mut buf, 47, 1, 0);

    assert_eq!(read_bits(&buf, 0, 7), 100);
    assert_eq!(read_bits(&buf, 7, 7), 64);
    assert_eq!(read_bits(&buf, 14, 7), 80);
    assert_eq!(read_bits(&buf, 21, 6), 33);
    assert_eq!(read_bits(&buf, 27, 6), 20);
    assert_eq!(read_bits(&buf, 33, 5), 15);
    assert_eq!(read_bits(&buf, 38, 8), 128);
    assert_eq!(read_bits(&buf, 46, 1), 1);
    assert_eq!(read_bits(&buf, 47, 1), 0);
}

#[test]
fn write_bits_lands_in_the_addressed_bytes() {
    // Exact bytes, not a round trip through `read_bits`: a writer that
    // computes the wrong byte index from `bitpos + i` must show here, at
    // an offset where it cannot underflow, rather than downstream as a
    // scrambled descriptor byte (which can name a reserved tier and send
    // a decode test into a minutes-long render).
    let mut buf = [0u8; 4];
    write_bits(&mut buf, 8, 8, 0xAB);
    assert_eq!(buf, [0, 0xAB, 0, 0]);
    let mut buf = [0u8; 4];
    write_bits(&mut buf, 13, 6, 0b10_1101);
    assert_eq!(buf, [0, 0b1010_0000, 0b0000_0101, 0]);
}

/// Every offset within three bytes and every width, over bytes that already
/// hold bits, against the definition: bit `i` of the value goes to bit
/// `at + i`, and nothing else changes.
#[test]
fn writes_only_the_addressed_bits() {
    let mut state = 0x9e37_79b9_u32;
    let mut next = || {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        state
    };
    for at in 0..24usize {
        for count in 0..=32u32 {
            for _ in 0..8 {
                let value = next();
                let before: [u8; 12] = core::array::from_fn(|_| (next() >> 13) as u8 & 0x11);
                let mut want = before;
                for i in 0..count as usize {
                    want[(at + i) / 8] |= ((value >> i & 1) as u8) << ((at + i) % 8);
                }
                let mut got = before;
                write_bits(&mut got, at, count, value);
                assert_eq!(got, want, "at={at} count={count} value={value:#x}");
            }
        }
    }
}

#[test]
fn a_reader_returns_the_fields_a_writer_put() {
    let fields = [
        (7, 100),
        (1, 1),
        (5, 0),
        (32, u32::MAX),
        (3, 6),
        (0, 0),
        (9, 300),
    ];
    let mut buf = [0u8; 10];
    let mut out = BitWriter::new(&mut buf, 3);
    for (count, value) in fields {
        out.put(count, value);
    }
    assert_eq!(out.position(), 3 + 7 + 1 + 5 + 32 + 3 + 9);
    let mut rest = BitReader::new(&buf, 3);
    for (count, value) in fields {
        assert_eq!(rest.take(count), value, "{count} bits");
    }
}
