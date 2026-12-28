#!/usr/bin/env python3
"""Which frequencies a hash carries, and in what order (spec 6.2, 8.2).

This is the reference for the selection order, written for reading rather than
speed. Run it to print an order:

    python3 spec/selection.py ASPECT_BYTE TIER COUNT
"""

import math
import sys

from constants import (
    BASE_LONG_EDGE,
    SEL_Q,
    SEL_WEIGHTS_Q12,
    render_level,
)

SEL_ONE = 1 << SEL_Q


def selection_key(px: int, py: int, tier: int) -> int:
    """Exact integer sort key of the frequency with px = cx*H and py = cy*W.

    It is priority * (1 + A * sin^2(2t)) * (1 + H * cos(2t)), where the priority
    is px^2 + py^2, t is the frequency's angle, and A and H are the tier's weights. Writing cos(2t) as
    d / p makes both factors polynomials in one ratio, so no float is needed.
    """
    s, t = px * px, py * py
    p, d = s + t, s - t
    x = abs(d) * SEL_ONE // p * (1 if d >= 0 else -1)  # truncated toward zero
    aniso, hv = SEL_WEIGHTS_Q12[tier]
    u = (SEL_ONE + aniso) * SEL_ONE - ((aniso * x * x) >> SEL_Q)
    v = SEL_ONE * SEL_ONE + hv * x
    return p * ((u * v) >> 32)


def round_half_away_from_zero(x: float) -> int:
    """The rounding the format uses everywhere (spec 2.2)."""
    return math.floor(x + 0.5) if x >= 0 else math.ceil(x - 0.5)


def decode_output_size(aspect_byte: int, tier: int) -> tuple[int, int]:
    """Natural render size (width, height) of an aspect byte at a tier.

    The rounded level-0 size is doubled, not re-derived at the larger size: the
    two disagree for most ratios, and both sides must get the same grid.
    """
    ratio = 2.0 ** (aspect_byte / 255.0 * 8.0 - 4.0)
    if ratio > 1.0:
        w, h = BASE_LONG_EDGE, max(round_half_away_from_zero(BASE_LONG_EDGE / ratio), 1)
    else:
        w, h = max(round_half_away_from_zero(BASE_LONG_EDGE * ratio), 1), BASE_LONG_EDGE
    level = render_level(tier)
    return w << level, h << level


def select_coefficients(aspect_byte: int, tier: int, k: int) -> list[tuple[int, int]]:
    """The first `k` frequencies (cx, cy) in transmission order."""
    w, h = decode_output_size(aspect_byte, tier)
    candidates = [
        (selection_key(cx * h, cy * w, tier), cx, cy)
        for cy in range(h)
        for cx in range(w)
        if (cx, cy) != (0, 0)
    ]
    return [(cx, cy) for _, cx, cy in sorted(candidates)[:k]]


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    for pair in select_coefficients(*map(int, sys.argv[1:])):
        print(*pair)
