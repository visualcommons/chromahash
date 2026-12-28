"""This reference against the shared test vectors.

The other checks only show that the reference agrees with itself.
"""

import json
from pathlib import Path

import reference
import selection
from checks import check
from constants import (
    ALPHA_FLAG_BIT,
    FORMAT_VERSION,
    MAX_TIER,
    TIER_BITS,
    VERSION_BITS,
    body_len_bytes,
)

VECTORS = Path(__file__).resolve().parents[1] / "test-vectors"


def _compare(file: str, actual, wanted) -> list:
    cases = json.loads((VECTORS / file).read_text(encoding="utf-8"))
    bad = [c["name"] for c in cases if actual(c) != wanted(c)]
    check(bool(cases) and not bad,
          f"{file}: {len(cases)} cases" + (f", wrong: {bad[:3]}" if bad else ""))
    return cases


def _descriptor(raw: list[int]) -> tuple[int, int, bool]:
    byte = raw[0]
    return (
        byte & ((1 << VERSION_BITS) - 1),
        (byte >> VERSION_BITS) & ((1 << TIER_BITS) - 1),
        bool((byte >> ALPHA_FLAG_BIT) & 1),
    )


def run() -> None:
    print("\nShared test vectors")
    _compare(
        "unit-aspect.json",
        lambda c: selection.decode_output_size(c["expected"]["byte"], c["input"]["tier"]),
        lambda c: (c["expected"]["output_width"], c["expected"]["output_height"]),
    )
    _compare(
        "unit-selection.json",
        lambda c: [
            list(p)
            for p in selection.select_coefficients(
                c["input"]["aspect_byte"], c["input"]["tier"], c["input"]["k"]
            )
        ],
        lambda c: c["expected"]["coeffs"],
    )

    def described(case: dict) -> tuple[int, int, int]:
        version, tier, has_alpha = _descriptor(case["expected"]["hash"])
        return version, tier, body_len_bytes(has_alpha, tier)

    cases = _compare(
        "integration-encode.json",
        described,
        lambda c: (FORMAT_VERSION, c["input"]["tier"], len(c["expected"]["hash"])),
    )
    seen = {_descriptor(c["expected"]["hash"])[1:] for c in cases}
    check(seen == {(t, a) for t in range(MAX_TIER + 1) for a in (False, True)},
          "the encode vectors cover every tier, opaque and with alpha")

    def encoded(case: dict) -> tuple[list[int], list[int]]:
        i = case["input"]
        raw = reference.encode(i["width"], i["height"], i["rgba"], i["gamut"], i["tier"])
        return raw, reference.Hash(raw).average_color()

    def rendered(case: dict) -> tuple[int, int, list[int]]:
        i = case["input"]
        no_cap = 1 << 16
        return reference.Hash(i["hash"]).render(
            i.get("max_width", no_cap), i.get("max_height", no_cap), i.get("output", "sRGB")
        )

    def raster(case: dict) -> tuple[int, int, list[int]]:
        e = case["expected"]
        return e["width"], e["height"], e["rgba"]

    def companded(case: dict) -> list[float] | int:
        i = case["input"]
        table = reference.levels(i["bits"], i["mu"])
        return reference.nearest(i["value"], i["scale"], table) if "value" in i else table

    print("\nThe format as the text describes it (reference.py)")
    _compare("unit-mulaw.json", companded, lambda c: next(iter(c["expected"].values())))
    _compare(
        "integration-encode.json",
        encoded,
        lambda c: (c["expected"]["hash"], c["expected"]["average_color"]),
    )
    _compare("integration-decode.json", rendered, raster)
    _compare("integration-decode-capped.json", rendered, raster)
    _compare("integration-decode-to.json", rendered, raster)
