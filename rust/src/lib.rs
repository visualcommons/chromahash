//! ChromaHash — a compact, perceptual image placeholder (LQIP).
//!
//! ChromaHash encodes any image into a compact code that decodes back
//! into a smooth, color-accurate thumbnail — the kind of blurred placeholder you
//! show while the full image loads. The default code is **32 bytes** ([`DEFAULT_TIER`]); a
//! [quality multiplier](ChromaHash::encode_with_quality) trades size for detail.
//! It works in the perceptual
//! [OKLab](https://bottosson.github.io/posts/oklab/) color space, supports
//! wide-gamut sources (Display P3, Adobe RGB, BT.2020, ProPhoto RGB) and an
//! alpha channel, and is bit-exact across platforms and languages: the same
//! input always produces the same 32 bytes. The core crate has **zero runtime
//! dependencies**.
//!
//! # Quick start
//!
//! ```
//! use chromahash::{ChromaHash, Gamut};
//!
//! // A 2×2 RGBA image (4 bytes per pixel).
//! let rgba: [u8; 16] = [
//!     255, 0, 0, 255, /**/ 0, 255, 0, 255,
//!     0, 0, 255, 255, /**/ 255, 255, 0, 255,
//! ];
//!
//! // Encode to a compact hash (the default tier = 32 bytes), tagging the source space.
//! let hash = ChromaHash::encode(2, 2, &rgba, Gamut::Srgb);
//! let bytes: &[u8] = hash.as_bytes(); // store or transmit these
//!
//! // Later: validate and reconstruct a placeholder at its natural size, or…
//! let (w, h, pixels) = ChromaHash::from_bytes(bytes).unwrap().decode();
//! assert_eq!(pixels.len(), (w * h * 4) as usize);
//!
//! // …grab just the average color for an instant solid-color fill.
//! let [r, g, b, a] = hash.average_color();
//! # let _ = (r, g, b, a);
//! ```
//!
//! # API surface
//!
//! [`ChromaHash`] is the whole public API:
//!
//! - [`ChromaHash::encode`] — image → hash.
//! - [`ChromaHash::decode`] / [`decode_to`](ChromaHash::decode_to) — hash → RGBA
//!   at its natural size, optionally in a chosen output [`Gamut`].
//! - [`decode_capped`](ChromaHash::decode_capped) /
//!   [`decode_capped_to`](ChromaHash::decode_capped_to) — render no larger than
//!   the given bounds (a band-limited render, free of aliasing).
//! - [`average_color`](ChromaHash::average_color) — the DC color, without a full
//!   decode.
//! - [`encode_with_quality`](ChromaHash::encode_with_quality) — image → hash at a
//!   chosen tier: 21, 32 or 108 bytes, ordered by quality.
//! - [`from_bytes`](ChromaHash::from_bytes) / [`as_bytes`](ChromaHash::as_bytes)
//!   — round-trip the raw bytes; `from_bytes` validates and is fallible.
//!
//! [`BatchEncoder`] amortizes setup across many images for higher throughput;
//! its output is byte-identical to calling [`ChromaHash::encode`] per image.
//!
//! # Versioning
//!
//! A hash describes itself: byte 0 carries the format version and the quality
//! tier, and the byte length follows from them. [`ChromaHash::from_bytes`]
//! checks all of this and returns [`ChromaHashError`] for anything malformed. A
//! hash it accepts always decodes. The format is not yet guaranteed stable
//! across releases before 1.0.
//!
//! # Feature flags
//!
//! - **`simd`** *(default)* — enable the SIMD backends (AVX2/SSE2, NEON,
//!   wasm simd128). Each replays the scalar path op-for-op, so output is
//!   byte-identical; disabling it only changes speed.
//! - **`spec-vectors`** *(default)* — compile the shared `spec/test-vectors`
//!   integration test. Test-only; no effect on the library.
//! - **`simd-diff-tests`** / **`full`** — opt-in scalar-vs-SIMD differential
//!   tests (dev-only). See `TESTING.md`.

mod aspect;
mod batch;
mod bits;
mod color;
mod constants;
mod dct;
mod decode;
mod encode;
mod header;
mod math_utils;
mod mulaw;
mod select;
mod simd;
#[cfg(test)]
mod test_vectors;
#[cfg(test)]
mod tests;
mod timing;
mod transfer;

pub use batch::{BatchEncoder, ImageInput};
/// Tier code of the **compact tier** — 21 bytes, the smallest and lowest-
/// fidelity tier, rendered at [`DEFAULT_TIER`]'s resolution.
pub use constants::COMPACT_TIER;
/// Tier code of the **default tier** — exactly 32 bytes, what
/// [`ChromaHash::encode`] produces.
///
/// Pass this rather than a literal to [`ChromaHash::encode_with_quality`]: the
/// codes are ordered by quality, so a bare `0` selects the compact tier.
pub use constants::DEFAULT_TIER;
/// The wire-format generation this build writes and accepts, as stored in byte 0.
pub use constants::FORMAT_VERSION;
pub use constants::Gamut;
/// The highest tier code [`ChromaHash::encode_with_quality`] accepts: 108
/// bytes, or 103 with alpha.
pub use constants::MAX_TIER;
/// Is `tier` a code this format defines? Codes above [`MAX_TIER`] are reserved.
pub use constants::is_valid_tier;

use constants::{
    ALPHA_FLAG_BIT, PREFIX_BITS, RESERVED_FLAG_BIT, TIER_BITS, VERSION_BITS, body_len_bytes,
};

/// Per-stage timing for `mise run benchmark:stages`. Not part of the public API.
#[cfg(feature = "bench-internals")]
#[doc(hidden)]
pub use timing::recorder as stage_timing;

/// ChromaHash: a compact LQIP (Low Quality Image Placeholder).
///
/// 32 bytes at the default tier; see
/// [`encode_with_quality`](Self::encode_with_quality) for the others.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChromaHash {
    hash: Box<[u8]>,
}

impl ChromaHash {
    /// Encode an image into a ChromaHash.
    ///
    /// - `w`, `h`: image dimensions (>= 1 each)
    /// - `rgba`: pixel data in RGBA format (4 bytes per pixel)
    /// - `gamut`: source color space
    ///
    /// # Panics
    ///
    /// Panics if `w` or `h` is 0, or if `rgba.len()` is not exactly
    /// `w * h * 4`.
    pub fn encode(w: u32, h: u32, rgba: &[u8], gamut: Gamut) -> Self {
        Self {
            hash: encode::encode(w, h, rgba, gamut, DEFAULT_TIER),
        }
    }

    /// Encode an image at an explicit `tier` (`0..=`[`MAX_TIER`], ordered by
    /// quality).
    ///
    /// [`COMPACT_TIER`] (0) is 21 bytes and [`DEFAULT_TIER`] (1) is 32; both
    /// decode to 32 px on the long edge. [`MAX_TIER`] (2) is 108 bytes and
    /// decodes to 64 px. A literal `0` selects the compact tier, not the default.
    ///
    /// # Panics
    ///
    /// Panics if `w` or `h` is 0, if `rgba.len()` is not exactly `w * h * 4`,
    /// or if `quality` is not a valid tier code (see [`is_valid_tier`]).
    pub fn encode_with_quality(w: u32, h: u32, rgba: &[u8], gamut: Gamut, quality: u8) -> Self {
        Self {
            hash: encode::encode(w, h, rgba, gamut, quality),
        }
    }

    /// Decode a ChromaHash into an RGBA image.
    /// Returns (width, height, rgba_pixels).
    ///
    /// A `ChromaHash` that exists has validated, so it decodes:
    /// [`from_bytes`](Self::from_bytes) checks the version, quality tier,
    /// reserved bits and exact byte length before it returns one, and
    /// [`encode`](Self::encode) / [`encode_with_quality`](Self::encode_with_quality)
    /// build one this build supports. A malformed or unsupported hash is
    /// refused at `from_bytes` and never reaches `decode`.
    pub fn decode(&self) -> (u32, u32, Vec<u8>) {
        self.decode_to(Gamut::Srgb)
    }

    /// Decode a ChromaHash into an RGBA image in the given output gamut.
    ///
    /// `output` selects the display gamut to render into: `Srgb`, `DisplayP3`,
    /// or `AdobeRgb`. Wide-gamut colors are rendered at full saturation when the
    /// target gamut can represent them, and clipped (relative-colorimetric) to
    /// the target otherwise. `Bt2020` and `ProPhotoRgb` are not display-output
    /// gamuts and fall back to sRGB. Returns (width, height, rgba_pixels).
    pub fn decode_to(&self, output: Gamut) -> (u32, u32, Vec<u8>) {
        self.decode_capped_to(u32::MAX, u32::MAX, output)
    }

    /// Decode a ChromaHash into an RGBA image, capped at the given max dimensions.
    /// Useful when the decoded size would exceed the source image dimensions.
    /// Returns (width, height, rgba_pixels).
    pub fn decode_capped(&self, max_w: u32, max_h: u32) -> (u32, u32, Vec<u8>) {
        self.decode_capped_to(max_w, max_h, Gamut::Srgb)
    }

    /// Decode capped at the given max dimensions, in the given output gamut.
    /// Returns (width, height, rgba_pixels).
    pub fn decode_capped_to(&self, max_w: u32, max_h: u32, output: Gamut) -> (u32, u32, Vec<u8>) {
        decode::decode(&self.hash, max_w, max_h, output)
    }

    /// Extract the average color without full decode.
    /// Returns [r, g, b, a] as u8 values.
    pub fn average_color(&self) -> [u8; 4] {
        decode::average_color(&self.hash)
    }

    /// Create a ChromaHash from raw encoded bytes, validating the format.
    ///
    /// Checks the version, quality tier, reserved bits, and that the byte length
    /// matches the length the header implies. Returns [`ChromaHashError`] for
    /// anything malformed; an `Ok` value is guaranteed to
    /// [`decode`](Self::decode) without error. This is the cheap, robust
    /// "is this a usable hash?" check — there is no separate checksum (a
    /// structurally valid hash that was corrupted into another valid hash simply
    /// decodes to a different image). Per spec §2.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ChromaHashError> {
        // Need at least the fixed descriptor + aspect + DC/scale prefix.
        if bytes.len() < (PREFIX_BITS as usize).div_ceil(8) {
            return Err(ChromaHashError::TooShort);
        }
        let b0 = bytes[0];
        if b0 & ((1 << VERSION_BITS) - 1) != FORMAT_VERSION {
            return Err(ChromaHashError::UnsupportedVersion);
        }
        let tier = (b0 >> VERSION_BITS) & ((1 << TIER_BITS) - 1);
        if !is_valid_tier(tier) {
            return Err(ChromaHashError::InvalidTier);
        }
        if (b0 >> RESERVED_FLAG_BIT) & 1 != 0 {
            return Err(ChromaHashError::ReservedBitSet);
        }
        let has_alpha = (b0 >> ALPHA_FLAG_BIT) & 1 == 1;
        if bytes.len() != body_len_bytes(has_alpha, tier) {
            return Err(ChromaHashError::LengthMismatch);
        }
        Ok(Self {
            hash: Box::from(bytes),
        })
    }

    /// Get the raw encoded bytes (length depends on the quality tier; 32 bytes
    /// at the default tier).
    pub fn as_bytes(&self) -> &[u8] {
        &self.hash
    }
}

/// Why a byte string is not a decodable [`ChromaHash`] — returned by
/// [`ChromaHash::from_bytes`]. Bytes that produce none of these are guaranteed
/// to decode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChromaHashError {
    /// Fewer bytes than the fixed header requires.
    TooShort,
    /// The `version` field names a format generation this build does not implement.
    UnsupportedVersion,
    /// The `tier` field is greater than [`MAX_TIER`].
    InvalidTier,
    /// A reserved header bit is set (must be 0).
    ReservedBitSet,
    /// The byte length does not match the length the header implies.
    LengthMismatch,
}

impl core::fmt::Display for ChromaHashError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(match self {
            ChromaHashError::TooShort => "byte string is shorter than the chromahash header",
            ChromaHashError::UnsupportedVersion => "unsupported chromahash format version",
            ChromaHashError::InvalidTier => "chromahash quality tier out of range",
            ChromaHashError::ReservedBitSet => "reserved chromahash header bit is set",
            ChromaHashError::LengthMismatch => "byte length does not match the chromahash header",
        })
    }
}

impl std::error::Error for ChromaHashError {}
