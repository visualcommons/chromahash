"""The layout, quantizer and selection rules, checked against each other."""

import math

import selection
from checks import check
from constants import (
    COMPACT_TIER,
    DEFAULT_TIER,
    LAYOUTS,
    MAX_TIER,
    MU_C,
    MU_L,
    PREFIX_BITS,
    ac_layout,
    body_bits,
    body_len_bytes,
    render_level,
)

TIERS = range(MAX_TIER + 1)
MODES = {False: "opaque", True: "alpha"}


def lengths() -> None:
    print("\nLengths and layouts")
    check(COMPACT_TIER < DEFAULT_TIER < MAX_TIER, "tier codes are ordered by size")
    check(len(LAYOUTS) == MAX_TIER + 1, "there is one layout row per tier")
    check(PREFIX_BITS == 54, "the fixed fields take 54 bits")
    for has_alpha, want in ((False, [21, 32, 108]), (True, [21, 32, 103])):
        got = [body_len_bytes(has_alpha, tier) for tier in TIERS]
        check(got == want, f"{MODES[has_alpha]} lengths are {got} bytes")
        spare = [8 * n - body_bits(has_alpha, t) for t, n in enumerate(got)]
        check(all(0 <= s < 8 for s in spare), f"{MODES[has_alpha]} spare bits: {spare}")
    for tier in TIERS:
        opaque, alpha = ac_layout(False, tier), ac_layout(True, tier)
        check(opaque.alpha.count == 0, f"tier {tier} opaque hashes carry no alpha codes")
        check(alpha.alpha.count > alpha.l.count,
              f"tier {tier} alpha hashes spend most codes on the silhouette")


def mu_law() -> None:
    print("\nMu-law")
    for mu in (MU_L, MU_C):
        def compress(v: float, mu: int = mu) -> float:
            return math.copysign(math.log1p(mu * abs(v)) / math.log1p(mu), v)

        def expand(c: float, mu: int = mu) -> float:
            return math.copysign(((1 + mu) ** abs(c) - 1) / mu, c)

        points = [i / 8 for i in range(-8, 9)]
        check(all(abs(expand(compress(v)) - v) < 1e-12 for v in points),
              f"mu = {mu} round-trips")
        for bits in sorted({f.bits for row in LAYOUTS for m in row for f in m}):
            top = (1 << bits) - 2
            check(expand((top // 2) / top * 2 - 1) == 0.0,
                  f"mu = {mu}: the centre code is exactly zero at {bits} bits")


def aspect() -> None:
    print("\nAspect byte")
    worst = 0.0
    for step in range(-400, 401):
        ratio = 2.0 ** (step / 100)
        byte = selection.round_half_away_from_zero((math.log2(ratio) + 4) / 8 * 255)
        back = 2.0 ** (byte / 255 * 8 - 4)
        worst = max(worst, abs(back / ratio - 1))
    check(worst < 0.011, f"the worst ratio error from 1:16 to 16:1 is {worst:.2%}")


def selection_order() -> None:
    print("\nSelection order")
    for tier in TIERS:
        need = max(f.count for mode in LAYOUTS[tier] for f in mode)
        smallest = min(
            w * h - 1
            for w, h in (selection.decode_output_size(b, tier) for b in range(256))
        )
        check(need <= smallest,
              f"tier {tier} needs {need} frequencies; the smallest grid has {smallest}")

    def first(aspect_byte: int, k: int, tier: int = 0) -> list[tuple[int, int]]:
        return selection.select_coefficients(aspect_byte, tier, k)

    check(first(128, 4) == [(0, 1), (1, 0), (0, 2), (1, 1)],
          "a square starts (0,1) (1,0) (0,2) (1,1)")
    check(all(first(128, 26) == first(128, 26, t) for t in TIERS),
          "the same frequencies come first at every tier")
    check(all(cy < 2 for _, cy in first(255, 26)),
          "a 16:1 image never selects a frequency its two rows cannot show")
    portrait = sorted((cy, cx) for cx, cy in first(64, 28))
    check(sorted(first(191, 28)) != portrait,
          "landscape and portrait orders are deliberately not mirror images")
    check(render_level(COMPACT_TIER) == render_level(DEFAULT_TIER) == 0,
          "the compact and default tiers render at the same size")


def run() -> None:
    lengths()
    mu_law()
    aspect()
    selection_order()
