"""`constants.py` against the constants written in the Rust and TypeScript code.

The sources are read as text. Constants are matched by name, so one that is
added, renamed or changed on one side only fails here.
"""

import ast
import re
from pathlib import Path

import constants
from checks import check

REPO = Path(__file__).resolve().parents[2]
RUST = ("rust/src/constants/mod.rs", "rust/src/constants/color.rs", "rust/src/select.rs")
TYPESCRIPT = tuple(
    f"typescript/src/{name}.ts" for name in ("header", "select", "color", "decode")
)

RUST_CONST = re.compile(r"^pub const ([A-Z][A-Z0-9_]*): [^=]*= (.*?);$", re.M | re.S)
TS_CONST = re.compile(r"^(?:export )?const ([A-Z][A-Z0-9_]*)(?:: \w+)? = (.*?);$", re.M | re.S)
LAYOUT_TABLE = re.compile(r"^const LAYOUTS: .*?= \[\n(.*?)^\];$", re.M | re.S)

# Lengths the implementations derive or write out for themselves.
DERIVED = {"PREFIX_BITS", "SEL_ONE"}


def _literals(pattern: re.Pattern, text: str) -> dict:
    """Constants with a literal number or matrix as their value."""
    out = {}
    for name, value in pattern.findall(text):
        try:
            out[name] = ast.literal_eval(value)
        except (SyntaxError, ValueError):
            continue
    return out


# Constants with one value per tier.
PER_TIER = {"TAPER", "SEL_WEIGHTS_Q12"}


def _layout_pairs(text: str) -> list[tuple[int, int]]:
    table = LAYOUT_TABLE.search(text)
    pairs = re.findall(r"[(\[](\d+), (\d+)[)\]]", table.group(1)) if table else []
    return [(int(count), int(bits)) for count, bits in pairs]


def _plain(value):
    """Lists for tuples, which the sources write either way."""
    return [_plain(v) for v in value] if isinstance(value, (list, tuple)) else value


def _spec_constants() -> dict:
    return {
        name: value
        for name, value in vars(constants).items()
        if name.isupper()
        and name not in DERIVED
        and (isinstance(value, (int, float)) or name.startswith(("M1_", "M2")) or name in PER_TIER)
    }


def run() -> None:
    print("\nConstants in the Rust and TypeScript sources")
    spec = _spec_constants()
    layouts = [tuple(field) for row in constants.LAYOUTS for mode in row for field in mode]
    for language, files, pattern in (
        ("Rust", RUST, RUST_CONST),
        ("TypeScript", TYPESCRIPT, TS_CONST),
    ):
        missing = [f for f in files if not (REPO / f).is_file()]
        if missing:
            check(False, f"{language} sources are missing: {missing}")
            continue
        text = "\n".join((REPO / f).read_text(encoding="utf-8") for f in files)
        found = {k: v for k, v in _literals(pattern, text).items() if k not in DERIVED}
        wrong = {n: v for n, v in found.items() if n in spec and _plain(v) != _plain(spec[n])}
        check(not wrong, f"{language}: {len(found)} constants agree"
              + (f", except {wrong}" if wrong else ""))
        unknown = sorted(found.keys() - spec.keys())
        check(not unknown, f"{language} has no constant the spec lacks"
              + (f", except {unknown}" if unknown else ""))
        if language == "Rust":
            absent = sorted(spec.keys() - found.keys())
            check(not absent, "Rust has every constant of the spec"
                  + (f", except {absent}" if absent else ""))
        check(_layout_pairs(text) == layouts, f"{language} has the same AC layouts")
