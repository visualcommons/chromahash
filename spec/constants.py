"""Every constant of the ChromaHash wire format.

These are the authoritative values. `spec/validate.py` derives the matrices from
first principles and compares every name here with the Rust and TypeScript
sources, so a value can only change in all three places at once.
"""

from typing import NamedTuple

# --- Byte 0 (spec 2.5) ---

# Wire-format generation. A decoder accepts this one at every tier, and 0 at
# tier 0, which version 1 did not change.
FORMAT_VERSION = 1
VERSION_BITS = 3
TIER_BITS = 3
ALPHA_FLAG_BIT = 6
RESERVED_FLAG_BIT = 7  # must be 0

# --- Tiers (spec 3.5) ---

COMPACT_TIER = 0  # 21 bytes, rendered at the default tier's size
DEFAULT_TIER = 1  # 32 bytes
MAX_TIER = 2  # 108 bytes, or 103 with alpha; codes 3 to 7 are reserved

# Long edge of the natural render at level 0, in pixels.
BASE_LONG_EDGE = 32


def render_level(tier: int) -> int:
    """How many times the natural render size doubles at a tier. The compact
    tier renders at the default tier's size, so codes 0 and 1 share level 0."""
    return max(0, tier - 1)


# --- Header fields (spec 3.1) ---

DESCRIPTOR_BITS = 16  # descriptor byte and aspect byte
L_DC_BITS = 7
A_DC_BITS = 7
B_DC_BITS = 7
L_SCALE_BITS = 6
A_SCALE_BITS = 6
B_SCALE_BITS = 5
# Present only with alpha.
ALPHA_DC_BITS = 5
ALPHA_SCALE_BITS = 4

# Everything before the alpha fields and the AC codes.
PREFIX_BITS = (
    DESCRIPTOR_BITS
    + L_DC_BITS
    + A_DC_BITS
    + B_DC_BITS
    + L_SCALE_BITS
    + A_SCALE_BITS
    + B_SCALE_BITS
)

# --- Ranges (spec 7.1, 7.2) ---

# The chroma DC ranges reach the OKLAB hull of sRGB, Display P3 and Adobe RGB
# together, so wide-gamut colours are not cut short.
MAX_CHROMA_A = 0.35
MAX_CHROMA_B = 0.33
# Largest AC scale each scale field can hold.
MAX_L_SCALE = 0.5
MAX_C_SCALE = 0.125
MAX_ALPHA_SCALE = 0.5

# --- Mu-law (spec 7.3) ---

MU_L = 5  # luma and alpha
MU_C = 8  # chroma

# How the encoder keeps false detail out (10.4)
CORRECTIONS = 8  # attempts after the first
REACH = 8  # how far "nearby" goes, in cells
FALSE_DETAIL_WEIGHT = 64  # against an error of the same size
# How strongly each tier fades its finest detail at the start: a channel's last
# coefficient is multiplied by exp(-TAPER)
TAPER = (0.1, 0.1, 0.75)

# --- Selection order (spec 6.2) ---

# Each tier's weights in Q12, against diagonals and against `cx`. Tier 0 uses 1.2
# and 0.15. The others favour no direction.
SEL_Q = 12
SEL_WEIGHTS_Q12 = ((4915, 614), (0, 0), (0, 0))

# --- AC layouts (spec 3.2) ---


class AcField(NamedTuple):
    """How many AC codes a channel has, and how many bits each takes."""

    count: int
    bits: int


class AcLayout(NamedTuple):
    """The AC codes of one hash. `c` applies to each of the two chroma channels."""

    l: AcField
    c: AcField
    alpha: AcField


# By tier, opaque first and then with alpha.
LAYOUTS = (
    (
        AcLayout(AcField(19, 4), AcField(6, 3), AcField(0, 3)),
        AcLayout(AcField(12, 4), AcField(1, 3), AcField(16, 3)),
    ),
    (
        AcLayout(AcField(28, 4), AcField(15, 3), AcField(0, 3)),
        AcLayout(AcField(22, 4), AcField(3, 3), AcField(28, 3)),
    ),
    (
        AcLayout(AcField(104, 5), AcField(36, 4), AcField(0, 3)),
        AcLayout(AcField(88, 4), AcField(12, 3), AcField(112, 3)),
    ),
)


def ac_layout(has_alpha: bool, tier: int) -> AcLayout:
    """The AC layout of a valid tier."""
    return LAYOUTS[tier][has_alpha]


def body_bits(has_alpha: bool, tier: int) -> int:
    """Bits a hash uses, before rounding up to whole bytes."""
    layout = ac_layout(has_alpha, tier)
    alpha_header = ALPHA_DC_BITS + ALPHA_SCALE_BITS if has_alpha else 0
    return (
        PREFIX_BITS
        + alpha_header
        + layout.l.count * layout.l.bits
        + 2 * layout.c.count * layout.c.bits
        + layout.alpha.count * layout.alpha.bits
    )


def body_len_bytes(has_alpha: bool, tier: int) -> int:
    """Length in bytes of a hash. The last byte's spare bits are 0."""
    return (body_bits(has_alpha, tier) + 7) // 8


# =========================================================================
# OKLAB Core Matrices (Björn Ottosson)
# =========================================================================

# M2: LMS (cube-root) → OKLAB [L, a, b]
# Property: M2 × [1, 1, 1]^T = [1, 0, 0]^T (white → L=1, a=0, b=0)
M2 = [
    [ 0.2104542553,  0.7936177850, -0.0040720468],
    [ 1.9779984951, -2.4285922050,  0.4505937099],
    [ 0.0259040371,  0.7827717662, -0.8086757660],
]

# M2_inv: OKLAB [L, a, b] → LMS (cube-root)
M2_INV = [
    [1.0000000000,  0.3963377774,  0.2158037573],
    [1.0000000000, -0.1055613458, -0.0638541728],
    [1.0000000000, -0.0894841775, -1.2914855480],
]

# =========================================================================
# M1 Matrices: Linear RGB → OKLAB LMS
# =========================================================================
# Each matrix converts from linear RGB in the specified gamut to the LMS
# space used by OKLAB. The full OKLAB forward transform is:
#
#   linear_rgb → LMS (M1) → cbrt → OKLAB (M2)
#
# Property: For all gamuts, M1 × [1, 1, 1]^T ≈ [1, 1, 1]^T
# (D65 white maps to LMS white)
#
# Derivation: M1[gamut] = M_LMS × M_XYZ[gamut], where M_LMS is the
# implicit XYZ→LMS matrix derived from Ottosson's M1[sRGB] and the
# standard sRGB XYZ matrix. See validate.py for full derivation.

# sRGB (IEC 61966-2-1) — Ottosson's published values
M1_SRGB = [
    [ 0.4122214708,  0.5363325363,  0.0514459929],
    [ 0.2119034982,  0.6806995451,  0.1073969566],
    [ 0.0883024619,  0.2817188376,  0.6299787005],
]

# Display P3 (DCI-P3 primaries, D65 white, sRGB transfer function)
M1_DISPLAY_P3 = [
    [ 0.4813798544,  0.4621183697,  0.0565017758],
    [ 0.2288319449,  0.6532168128,  0.1179512422],
    [ 0.0839457557,  0.2241652689,  0.6918889754],
]

# Adobe RGB (1998)
M1_ADOBE_RGB = [
    [ 0.5764322615,  0.3699132211,  0.0536545174],
    [ 0.2963164739,  0.5916761266,  0.1120073994],
    [ 0.1234782548,  0.2194986958,  0.6570230494],
]

# BT.2020 (ITU-R BT.2020)
M1_BT2020 = [
    [ 0.6167557872,  0.3601983994,  0.0230458134],
    [ 0.2651330640,  0.6358393641,  0.0990275718],
    [ 0.1001026342,  0.2039065194,  0.6959908464],
]

# ProPhoto RGB (ROMM RGB) — includes Bradford adaptation from D50 to D65
M1_PROPHOTO_RGB = [
    [ 0.7154484635,  0.3527915480, -0.0682400115],
    [ 0.2744116551,  0.6677976408,  0.0577907040],
    [ 0.1097844385,  0.1861982875,  0.7040172740],
]

# =========================================================================
# M1_inv: OKLAB LMS → Linear RGB (Decoder Matrices)
# =========================================================================
# One inverse per supported display-output gamut (§11.1): sRGB (the default
# and the fallback for BT.2020/ProPhoto output requests), Display P3, and
# Adobe RGB. sRGB values are Ottosson's published constants; the others are
# the inverses of the corresponding M1 matrices above (verified by
# validate.py).

M1_INV_SRGB = [
    [ 4.0767416621, -3.3077115913,  0.2309699292],
    [-1.2684380046,  2.6097574011, -0.3413193965],
    [-0.0041960863, -0.7034186147,  1.7076147010],
]

M1_INV_DISPLAY_P3 = [
    [ 3.1277689869, -2.2571357957,  0.1293668089],
    [-1.0910090475,  2.4133317585, -0.3223227108],
    [-0.0260108130, -0.5080413260,  1.5340521389],
]

M1_INV_ADOBE_RGB = [
    [ 2.5540368478, -1.6219762024,  0.0679393544],
    [-1.2684380042,  2.6097574007, -0.3413193963],
    [-0.0562347471, -0.5670418342,  1.6232765812],
]

# =========================================================================
# Gamut Chromaticity Coordinates (CIE 1931 xy)
# =========================================================================
# Used by validate.py to independently derive M1 matrices from first
# principles. These are from the respective color space standards.

GAMUT_PRIMARIES = {
    "sRGB": {
        "R": (0.6400, 0.3300),
        "G": (0.3000, 0.6000),
        "B": (0.1500, 0.0600),
        "white": "D65",
    },
    "Display P3": {
        "R": (0.6800, 0.3200),
        "G": (0.2650, 0.6900),
        "B": (0.1500, 0.0600),
        "white": "D65",
    },
    "Adobe RGB": {
        "R": (0.6400, 0.3300),
        "G": (0.2100, 0.7100),
        "B": (0.1500, 0.0600),
        "white": "D65",
    },
    "BT.2020": {
        "R": (0.7080, 0.2920),
        "G": (0.1700, 0.7970),
        "B": (0.1310, 0.0460),
        "white": "D65",
    },
    "ProPhoto RGB": {
        "R": (0.734699, 0.265301),
        "G": (0.159597, 0.840403),
        "B": (0.036598, 0.000105),
        "white": "D50",
    },
}

# Standard illuminant chromaticities
D65_XY = (0.3127, 0.3290)
D50_XY = (0.3457, 0.3585)

# Bradford chromatic adaptation matrix (CIE)
M_BRADFORD = [
    [ 0.8951000,  0.2664000, -0.1614000],
    [-0.7502000,  1.7135000,  0.0367000],
    [ 0.0389000, -0.0685000,  1.0296000],
]
