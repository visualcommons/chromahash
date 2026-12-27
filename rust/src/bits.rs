//! Fields of up to 32 bits, least significant bit first (spec §12.6).

#[cfg(test)]
mod tests;

/// Appends fields to a zeroed buffer.
pub struct BitWriter<'a> {
    bytes: &'a mut [u8],
    at: usize,
}

impl<'a> BitWriter<'a> {
    /// Start at bit `at` of `bytes`, whose bits from there on must be 0.
    pub fn new(bytes: &'a mut [u8], at: usize) -> Self {
        Self { bytes, at }
    }

    /// Append the low `count` bits of `value`.
    pub fn put(&mut self, count: u32, value: u32) {
        write_bits(self.bytes, self.at, count, value);
        self.at += count as usize;
    }

    /// Bits written so far, counted from the start of the buffer.
    pub fn position(&self) -> usize {
        self.at
    }
}

/// Reads consecutive fields.
pub struct BitReader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> BitReader<'a> {
    pub fn new(bytes: &'a [u8], at: usize) -> Self {
        Self { bytes, at }
    }

    pub fn take(&mut self, count: u32) -> u32 {
        let value = read_bits(self.bytes, self.at, count);
        self.at += count as usize;
        value
    }
}

/// OR the low `count` bits of `value` into `bytes` at bit `at`, a byte at a
/// time. A field and its offset within a byte take at most 39 bits, so both fit
/// one 64-bit word.
pub fn write_bits(bytes: &mut [u8], at: usize, count: u32, value: u32) {
    debug_assert!(count <= 32, "a field is at most 32 bits wide");
    if count == 0 {
        return;
    }
    let word = (value as u64 & ((1 << count) - 1)) << (at % 8);
    let last = (at + count as usize - 1) / 8;
    for (k, byte) in bytes[at / 8..=last].iter_mut().enumerate() {
        *byte |= (word >> (8 * k)) as u8;
    }
}

/// Read `count` bits of `bytes` from bit `at`.
pub fn read_bits(bytes: &[u8], at: usize, count: u32) -> u32 {
    let mut value = 0;
    for i in 0..count as usize {
        let bit = at + i;
        if bytes[bit / 8] & (1 << (bit % 8)) != 0 {
            value |= 1 << i;
        }
    }
    value
}
