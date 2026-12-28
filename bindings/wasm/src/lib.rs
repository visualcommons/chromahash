//! WebAssembly bindings for ChromaHash.
//!
//! A thin `wasm-bindgen` wrapper over the zero-dependency [`chromahash`] core,
//! built with `wasm-pack` and consumed by the TypeScript web package. Exposes the
//! full encode + decode surface; output is byte-identical to every other
//! ChromaHash implementation.
//!
//! Batch encoding is deliberately *not* exposed here: WebAssembly cannot use the
//! core's worker pool without `SharedArrayBuffer` + COOP/COEP, so the TypeScript
//! layer implements `encodeBatch` by looping this single-image `encode`.

use chromahash::{ChromaHash as CoreHash, Gamut as CoreGamut, OutputGamut, MAX_TIER};
use wasm_bindgen::prelude::*;

// ─── quality tiers ────────────────────────────────────────────────────────────
//
// Exported so the TypeScript package can name the tiers instead of restating
// codes the format is free to renumber. wasm-bindgen has no constant export, so
// these are zero-cost functions the TS layer reads once.

/// The lowest quality tier: a 21-byte hash. Tier codes are ordered by quality.
#[wasm_bindgen(js_name = compactTier)]
pub fn compact_tier() -> u8 {
    chromahash::COMPACT_TIER
}

/// The default quality tier: a 32-byte hash. What `encode` uses.
#[wasm_bindgen(js_name = defaultTier)]
pub fn default_tier() -> u8 {
    chromahash::DEFAULT_TIER
}

/// The highest quality tier this build implements; higher codes are reserved.
#[wasm_bindgen(js_name = maxTier)]
pub fn max_tier() -> u8 {
    MAX_TIER
}

/// The format generation this build writes and accepts (the `version` field of
/// byte 0).
#[wasm_bindgen(js_name = formatVersion)]
pub fn format_version() -> u8 {
    chromahash::FORMAT_VERSION
}

/// Validate an encode's arguments, mirroring the C ABI check for check. The core
/// panics on any of these, and a panic in WebAssembly aborts the instance — every
/// later call on the module then fails — so they are turned into thrown errors.
fn check_encode_args(w: u32, h: u32, rgba_len: usize, quality: u8) -> Result<(), JsError> {
    if w == 0 || h == 0 {
        return Err(JsError::new(&format!(
            "width and height must be >= 1 (got {w}x{h})"
        )));
    }
    let expected = (w as usize)
        .checked_mul(h as usize)
        .and_then(|p| p.checked_mul(4));
    if expected != Some(rgba_len) {
        return Err(JsError::new(&format!(
            "rgba length must equal width * height * 4 (expected {}, got {rgba_len})",
            expected.map_or("an overflowing count".to_string(), |n| n.to_string())
        )));
    }
    if quality > MAX_TIER {
        return Err(JsError::new(&format!(
            "quality tier must be 0..={MAX_TIER} (got {quality})"
        )));
    }
    Ok(())
}

/// Source or output color space. Mirrors [`chromahash::Gamut`].
#[wasm_bindgen]
#[derive(Debug, Clone, Copy)]
pub enum Gamut {
    Srgb,
    DisplayP3,
    AdobeRgb,
    Bt2020,
    ProPhotoRgb,
}

impl From<Gamut> for CoreGamut {
    fn from(g: Gamut) -> Self {
        match g {
            Gamut::Srgb => CoreGamut::Srgb,
            Gamut::DisplayP3 => CoreGamut::DisplayP3,
            Gamut::AdobeRgb => CoreGamut::AdobeRgb,
            Gamut::Bt2020 => CoreGamut::Bt2020,
            Gamut::ProPhotoRgb => CoreGamut::ProPhotoRgb,
        }
    }
}

/// The gamut to render into, or an error naming one that is only a source.
fn output_gamut(g: Gamut) -> Result<OutputGamut, JsError> {
    OutputGamut::try_from(CoreGamut::from(g)).map_err(|e| JsError::new(&e.to_string()))
}

/// A decoded RGBA image, at most 64 px on each side. `rgba` is row-major, 4 bytes/pixel
/// (R, G, B, A) and crosses to JS as a `Uint8Array`.
#[wasm_bindgen]
pub struct DecodeResult {
    #[wasm_bindgen(readonly)]
    pub width: u32,
    #[wasm_bindgen(readonly)]
    pub height: u32,
    rgba: Vec<u8>,
}

impl From<(u32, u32, Vec<u8>)> for DecodeResult {
    fn from((width, height, rgba): (u32, u32, Vec<u8>)) -> Self {
        Self {
            width,
            height,
            rgba,
        }
    }
}

#[wasm_bindgen]
impl DecodeResult {
    /// The decoded pixels, copied once, straight from the wasm heap into a new
    /// JS `Uint8Array`. Returning a `Vec<u8>` would copy them twice: a clone in
    /// the wasm heap, then wasm-bindgen's copy of that clone out to JS before it
    /// frees it.
    #[wasm_bindgen(getter)]
    pub fn rgba(&self) -> js_sys::Uint8Array {
        js_sys::Uint8Array::from(self.rgba.as_slice())
    }
}

/// A ChromaHash placeholder (variable length — 32 bytes at the default tier).
/// Mirrors [`chromahash::ChromaHash`].
#[wasm_bindgen]
pub struct ChromaHash {
    inner: CoreHash,
}

#[wasm_bindgen]
impl ChromaHash {
    /// Encode an RGBA image (4 bytes/pixel) into a default-tier (32-byte)
    /// ChromaHash. Throws if a dimension is zero or `rgba.len() != w * h * 4`.
    pub fn encode(w: u32, h: u32, rgba: &[u8], gamut: Gamut) -> Result<ChromaHash, JsError> {
        Self::encode_with_quality(w, h, rgba, gamut, chromahash::DEFAULT_TIER)
    }

    /// Encode at an explicit quality tier (0..=2, ordered by quality). Tier 1 is
    /// the 32-byte default and tier 0 the 21-byte compact tier; each higher code
    /// carries more detail in a larger hash. Throws on invalid dimensions, an
    /// rgba length that disagrees with them, or a reserved tier code.
    #[wasm_bindgen(js_name = encodeWithQuality)]
    pub fn encode_with_quality(
        w: u32,
        h: u32,
        rgba: &[u8],
        gamut: Gamut,
        quality: u8,
    ) -> Result<ChromaHash, JsError> {
        check_encode_args(w, h, rgba.len(), quality)?;
        Ok(ChromaHash {
            inner: CoreHash::encode_with_quality(w, h, rgba, gamut.into(), quality),
        })
    }

    /// Reconstruct from raw hash bytes. Throws if `bytes` is not a valid
    /// ChromaHash.
    #[wasm_bindgen(js_name = fromBytes)]
    pub fn from_bytes(bytes: &[u8]) -> Result<ChromaHash, JsError> {
        let inner = CoreHash::from_bytes(bytes).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(ChromaHash { inner })
    }

    /// Decode into an sRGB RGBA image, at most 32 px on each side, or 64 at the
    /// highest tier.
    pub fn decode(&self) -> DecodeResult {
        self.inner.decode().into()
    }

    /// Decode into an RGBA image in the given output gamut: sRGB, Display P3 or
    /// Adobe RGB. Throws for any other.
    #[wasm_bindgen(js_name = decodeTo)]
    pub fn decode_to(&self, output: Gamut) -> Result<DecodeResult, JsError> {
        Ok(self.inner.decode_to(output_gamut(output)?).into())
    }

    /// Decode into an sRGB RGBA image, capped at the given maximum dimensions.
    #[wasm_bindgen(js_name = decodeCapped)]
    pub fn decode_capped(&self, max_w: u32, max_h: u32) -> DecodeResult {
        self.inner.decode_capped(max_w, max_h).into()
    }

    /// Capped decode (see `decodeCapped`) in the given output gamut.
    #[wasm_bindgen(js_name = decodeCappedTo)]
    pub fn decode_capped_to(
        &self,
        max_w: u32,
        max_h: u32,
        output: Gamut,
    ) -> Result<DecodeResult, JsError> {
        let output = output_gamut(output)?;
        Ok(self.inner.decode_capped_to(max_w, max_h, output).into())
    }

    /// Extract the average color without a full decode, as `[r, g, b, a]`.
    #[wasm_bindgen(js_name = averageColor)]
    pub fn average_color(&self) -> Vec<u8> {
        self.inner.average_color().to_vec()
    }

    /// The raw hash bytes (32 at the default tier, more at higher tiers).
    #[wasm_bindgen(js_name = asBytes)]
    pub fn as_bytes(&self) -> Vec<u8> {
        self.inner.as_bytes().to_vec()
    }
}
