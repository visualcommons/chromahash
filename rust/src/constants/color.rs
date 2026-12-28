//! Source and output colour spaces, and the matrices between them and OKLAB.

/// Gamut identifiers for source color spaces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gamut {
    Srgb,
    DisplayP3,
    AdobeRgb,
    Bt2020,
    ProPhotoRgb,
}

/// A colour space a hash can be rendered into.
///
/// Fewer than [`Gamut`]: the stored chroma just covers these three, and the
/// others are not display targets. BT.2020 would also need the HDR brightness
/// that encoding removed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum OutputGamut {
    #[default]
    Srgb,
    DisplayP3,
    AdobeRgb,
}

/// A [`Gamut`] that a hash can be encoded from but not rendered into.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnsupportedOutputGamut(pub Gamut);

impl core::fmt::Display for UnsupportedOutputGamut {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        write!(
            f,
            "{:?} is not an output gamut (use sRGB, Display P3 or Adobe RGB)",
            self.0
        )
    }
}

impl std::error::Error for UnsupportedOutputGamut {}

impl TryFrom<Gamut> for OutputGamut {
    type Error = UnsupportedOutputGamut;

    fn try_from(gamut: Gamut) -> Result<Self, Self::Error> {
        match gamut {
            Gamut::Srgb => Ok(Self::Srgb),
            Gamut::DisplayP3 => Ok(Self::DisplayP3),
            Gamut::AdobeRgb => Ok(Self::AdobeRgb),
            Gamut::Bt2020 | Gamut::ProPhotoRgb => Err(UnsupportedOutputGamut(gamut)),
        }
    }
}

/// M2: LMS (cube-root) → OKLAB [L, a, b] (Ottosson).
pub const M2: [[f64; 3]; 3] = [
    [0.2104542553, 0.7936177850, -0.0040720468],
    [1.9779984951, -2.4285922050, 0.4505937099],
    [0.0259040371, 0.7827717662, -0.8086757660],
];

/// M2_INV: OKLAB [L, a, b] → LMS (cube-root).
pub const M2_INV: [[f64; 3]; 3] = [
    [1.0000000000, 0.3963377774, 0.2158037573],
    [1.0000000000, -0.1055613458, -0.0638541728],
    [1.0000000000, -0.0894841775, -1.2914855480],
];

/// M1[sRGB]: Linear sRGB → LMS (Ottosson published).
pub const M1_SRGB: [[f64; 3]; 3] = [
    [0.4122214708, 0.5363325363, 0.0514459929],
    [0.2119034982, 0.6806995451, 0.1073969566],
    [0.0883024619, 0.2817188376, 0.6299787005],
];

/// M1[Display P3]: Linear Display P3 → LMS.
pub const M1_DISPLAY_P3: [[f64; 3]; 3] = [
    [0.4813798544, 0.4621183697, 0.0565017758],
    [0.2288319449, 0.6532168128, 0.1179512422],
    [0.0839457557, 0.2241652689, 0.6918889754],
];

/// M1[Adobe RGB]: Linear Adobe RGB → LMS.
pub const M1_ADOBE_RGB: [[f64; 3]; 3] = [
    [0.5764322615, 0.3699132211, 0.0536545174],
    [0.2963164739, 0.5916761266, 0.1120073994],
    [0.1234782548, 0.2194986958, 0.6570230494],
];

/// M1[BT.2020]: Linear BT.2020 → LMS.
pub const M1_BT2020: [[f64; 3]; 3] = [
    [0.6167557872, 0.3601983994, 0.0230458134],
    [0.2651330640, 0.6358393641, 0.0990275718],
    [0.1001026342, 0.2039065194, 0.6959908464],
];

/// M1[ProPhoto RGB]: Linear ProPhoto RGB → LMS (includes Bradford D50→D65).
pub const M1_PROPHOTO_RGB: [[f64; 3]; 3] = [
    [0.7154484635, 0.3527915480, -0.0682400115],
    [0.2744116551, 0.6677976408, 0.0577907040],
    [0.1097844385, 0.1861982875, 0.7040172740],
];

/// M1_INV[sRGB]: LMS → Linear sRGB (decoder matrix, Ottosson published).
pub const M1_INV_SRGB: [[f64; 3]; 3] = [
    [4.0767416621, -3.3077115913, 0.2309699292],
    [-1.2684380046, 2.6097574011, -0.3413193965],
    [-0.0041960863, -0.7034186147, 1.7076147010],
];

/// M1_INV[Display P3]: LMS → Linear Display P3 (inverse of M1_DISPLAY_P3).
pub const M1_INV_DISPLAY_P3: [[f64; 3]; 3] = [
    [3.1277689869, -2.2571357957, 0.1293668089],
    [-1.0910090475, 2.4133317585, -0.3223227108],
    [-0.0260108130, -0.5080413260, 1.5340521389],
];

/// M1_INV[Adobe RGB]: LMS → Linear Adobe RGB (inverse of M1_ADOBE_RGB).
pub const M1_INV_ADOBE_RGB: [[f64; 3]; 3] = [
    [2.5540368478, -1.6219762024, 0.0679393544],
    [-1.2684380042, 2.6097574007, -0.3413193963],
    [-0.0562347471, -0.5670418342, 1.6232765812],
];

impl Gamut {
    /// Return the M1 matrix for this gamut (linear gamut RGB → LMS), used at
    /// encode to ingest any source gamut.
    pub(crate) fn m1_matrix(self) -> &'static [[f64; 3]; 3] {
        match self {
            Gamut::Srgb => &M1_SRGB,
            Gamut::DisplayP3 => &M1_DISPLAY_P3,
            Gamut::AdobeRgb => &M1_ADOBE_RGB,
            Gamut::Bt2020 => &M1_BT2020,
            Gamut::ProPhotoRgb => &M1_PROPHOTO_RGB,
        }
    }
}

impl OutputGamut {
    /// The inverse M1 matrix (LMS → linear RGB of this gamut), used at decode.
    pub(crate) fn m1_inv_matrix(self) -> &'static [[f64; 3]; 3] {
        match self {
            Self::Srgb => &M1_INV_SRGB,
            Self::DisplayP3 => &M1_INV_DISPLAY_P3,
            Self::AdobeRgb => &M1_INV_ADOBE_RGB,
        }
    }

    /// Whether this gamut uses the Adobe RGB curve (γ = 2.2). sRGB and
    /// Display P3 share the sRGB one.
    pub(crate) fn uses_adobe_gamma(self) -> bool {
        matches!(self, Self::AdobeRgb)
    }
}
