"""The colour matrices, derived from published chromaticities (spec 4, 12)."""

import math

from checks import check
from constants import (
    D50_XY,
    D65_XY,
    GAMUT_PRIMARIES,
    M1_ADOBE_RGB,
    M1_BT2020,
    M1_DISPLAY_P3,
    M1_INV_ADOBE_RGB,
    M1_INV_DISPLAY_P3,
    M1_INV_SRGB,
    M1_PROPHOTO_RGB,
    M1_SRGB,
    M2,
    M2_INV,
    M_BRADFORD,
    MAX_CHROMA_A,
    MAX_CHROMA_B,
)

STORED_M1 = {
    "sRGB": M1_SRGB,
    "Display P3": M1_DISPLAY_P3,
    "Adobe RGB": M1_ADOBE_RGB,
    "BT.2020": M1_BT2020,
    "ProPhoto RGB": M1_PROPHOTO_RGB,
}

MATRIX_TOL = 1e-7  # derived against stored elements
IDENTITY_TOL = 5e-8  # the published values carry 10 digits
WHITE_TOL = 1e-8


# --- Pure-Python linear algebra (no numpy dependency) ---

def matmul(A, B):
    n, k, m = len(A), len(B), len(B[0])
    C = [[0.0] * m for _ in range(n)]
    for i in range(n):
        for j in range(m):
            for m_ in range(k):
                C[i][j] += A[i][m_] * B[m_][j]
    return C


def matvec(A, v):
    return [sum(A[i][j] * v[j] for j in range(len(v))) for i in range(len(A))]


def matscale_cols(M, s):
    return [[M[i][j] * s[j] for j in range(len(M[0]))] for i in range(len(M))]


def mat_inv_3x3(M):
    a, b, c = M[0]
    d, e, f = M[1]
    g, h, k = M[2]
    det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
    inv_det = 1.0 / det
    return [
        [(e * k - f * h) * inv_det, (c * h - b * k) * inv_det, (b * f - c * e) * inv_det],
        [(f * g - d * k) * inv_det, (a * k - c * g) * inv_det, (c * d - a * f) * inv_det],
        [(d * h - e * g) * inv_det, (b * g - a * h) * inv_det, (a * e - b * d) * inv_det],
    ]


def diag3(v):
    return [[v[0], 0, 0], [0, v[1], 0], [0, 0, v[2]]]


def mat_max_diff(A, B):
    return max(abs(A[i][j] - B[i][j]) for i in range(3) for j in range(3))


def identity_error(M):
    return max(abs(M[i][j] - (1.0 if i == j else 0.0)) for i in range(3) for j in range(3))


# --- Matrix derivation from chromaticity coordinates ---

def xy_to_XYZ(x, y):
    return [x / y, 1.0, (1.0 - x - y) / y]


def rgb_to_xyz_matrix(primaries_xy, white_xy):
    """Compute 3×3 linear RGB → CIE XYZ matrix from chromaticities."""
    R = xy_to_XYZ(*primaries_xy[0])
    G = xy_to_XYZ(*primaries_xy[1])
    B = xy_to_XYZ(*primaries_xy[2])
    M = [[R[i], G[i], B[i]] for i in range(3)]
    W = xy_to_XYZ(*white_xy)
    S = matvec(mat_inv_3x3(M), W)
    return matscale_cols(M, S)


def bradford_adapt(src_xy, dst_xy):
    """Bradford chromatic adaptation matrix."""
    src_XYZ = xy_to_XYZ(*src_xy)
    dst_XYZ = xy_to_XYZ(*dst_xy)
    M_inv = mat_inv_3x3(M_BRADFORD)
    src_lms = matvec(M_BRADFORD, src_XYZ)
    dst_lms = matvec(M_BRADFORD, dst_XYZ)
    scale = [dst_lms[i] / src_lms[i] for i in range(3)]
    return matmul(M_inv, matmul(diag3(scale), M_BRADFORD))


def derive_m1(gamut_name: str) -> list:
    """Derive M1[gamut] from first principles using Ottosson's M1[sRGB]."""
    info = GAMUT_PRIMARIES[gamut_name]
    white_xy = D65_XY if info["white"] == "D65" else D50_XY
    primaries = [info["R"], info["G"], info["B"]]

    # Derive implicit M_LMS from Ottosson's M1[sRGB]
    M_XYZ_sRGB = rgb_to_xyz_matrix(
        [GAMUT_PRIMARIES["sRGB"]["R"],
         GAMUT_PRIMARIES["sRGB"]["G"],
         GAMUT_PRIMARIES["sRGB"]["B"]],
        D65_XY,
    )
    M_LMS = matmul(M1_SRGB, mat_inv_3x3(M_XYZ_sRGB))

    # Compute target gamut XYZ matrix
    M_XYZ = rgb_to_xyz_matrix(primaries, white_xy)

    # Apply Bradford adaptation if not D65
    if info["white"] != "D65":
        M_adapt = bradford_adapt(white_xy, D65_XY)
        M_XYZ = matmul(M_adapt, M_XYZ)

    return matmul(M_LMS, M_XYZ)


# --- Validation checks ---

def validate_matrix_inverses():
    """Check M2 × M2_inv ≈ I and M1[g] × M1_inv[g] ≈ I for each output gamut."""
    print("\nMatrix inverse relationships")

    product = matmul(M2, M2_INV)
    err = identity_error(product)
    check(err < IDENTITY_TOL, f"M2 × M2_inv ≈ I (err={err:.2e})")

    # Every display-output gamut the decoder supports (§11.1) must ship a
    # stored inverse that (a) multiplies with its M1 to identity and
    # (b) matches the inverse computed from M1 from first principles.
    output_gamuts = [
        ("sRGB", M1_SRGB, M1_INV_SRGB),
        ("Display P3", M1_DISPLAY_P3, M1_INV_DISPLAY_P3),
        ("Adobe RGB", M1_ADOBE_RGB, M1_INV_ADOBE_RGB),
    ]
    for name, m1, m1_inv in output_gamuts:
        product = matmul(m1, m1_inv)
        err = identity_error(product)
        check(err < IDENTITY_TOL, f"M1[{name}] × M1_inv[{name}] ≈ I (err={err:.2e})")

        m1_inv_computed = mat_inv_3x3(m1)
        diff = mat_max_diff(m1_inv_computed, m1_inv)
        check(diff < 1e-8, f"M1_inv[{name}] matches inv(M1[{name}]) (diff={diff:.2e})")


def validate_white_point():
    """Check M1[gamut] × (1,1,1) ≈ (1,1,1) for all gamuts."""
    print("\nWhite point mapping: M1 × (1,1,1) ≈ (1,1,1)")

    for name, M1 in STORED_M1.items():
        w = matvec(M1, [1.0, 1.0, 1.0])
        err = max(abs(v - 1.0) for v in w)
        check(err < WHITE_TOL, f"M1[{name}] (err={err:.2e})")

    # M2 × (1,1,1) = (1, 0, 0)
    r = matvec(M2, [1.0, 1.0, 1.0])
    err = abs(r[0] - 1.0) + abs(r[1]) + abs(r[2])
    check(err < IDENTITY_TOL, f"M2 × (1,1,1) ≈ (1,0,0) (err={err:.2e})")


def validate_m1_derivation():
    """Check stored M1 matrices match first-principles derivation."""
    print("\nM1 matrices match chromaticity-based derivation")

    for name in STORED_M1:
        derived = derive_m1(name)
        stored = STORED_M1[name]
        diff = mat_max_diff(derived, stored)
        check(diff < MATRIX_TOL, f"M1[{name}] (diff={diff:.2e})")


def validate_oklab_bounds():
    """The chroma DC ranges must cover sRGB, Display P3 and Adobe RGB, and not
    by more than 10%, which would waste precision (spec 7.1)."""
    print("\nChroma DC ranges against the display gamuts")

    union_max_a = 0.0
    union_max_b = 0.0

    for m1 in (M1_SRGB, M1_DISPLAY_P3, M1_ADOBE_RGB):
        for r in [0.0, 1.0]:
            for g in [0.0, 1.0]:
                for b in [0.0, 1.0]:
                    if r == 0 and g == 0 and b == 0:
                        continue
                    lms = matvec(m1, [r, g, b])
                    lms_cbrt = [math.copysign(abs(x) ** (1 / 3), x) for x in lms]
                    lab = matvec(M2, lms_cbrt)
                    union_max_a = max(union_max_a, abs(lab[1]))
                    union_max_b = max(union_max_b, abs(lab[2]))

    check(MAX_CHROMA_A >= union_max_a,
          f"MAX_CHROMA_A={MAX_CHROMA_A} ≥ sRGB∪P3∪Adobe hull max |a|={union_max_a:.4f}")
    check(MAX_CHROMA_B >= union_max_b,
          f"MAX_CHROMA_B={MAX_CHROMA_B} ≥ sRGB∪P3∪Adobe hull max |b|={union_max_b:.4f}")
    # Ranges should be tight: more than ~10% slack wastes quantization precision.
    check(MAX_CHROMA_A <= union_max_a * 1.1,
          f"MAX_CHROMA_A={MAX_CHROMA_A} ≤ 1.1 × union hull max |a| (tight range)")
    check(MAX_CHROMA_B <= union_max_b * 1.1,
          f"MAX_CHROMA_B={MAX_CHROMA_B} ≤ 1.1 × union hull max |b| (tight range)")


def run() -> None:
    validate_matrix_inverses()
    validate_white_point()
    validate_m1_derivation()
    validate_oklab_bounds()
