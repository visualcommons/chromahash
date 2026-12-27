#!/usr/bin/env python3
"""Check the format's reference values.

Derives the colour matrices from published chromaticities, checks the layout
and selection rules, and compares the result with the shared test vectors and
with the Rust and TypeScript sources.

    python3 spec/validate.py

Exits 1 if any check fails.
"""

import sys

import checks
from checks import color, format, implementations, vectors


def main() -> int:
    for module in (color, format, vectors, implementations):
        module.run()
    print(f"\n{checks.passed} passed, {checks.failed} failed")
    return 1 if checks.failed else 0


if __name__ == "__main__":
    sys.exit(main())
