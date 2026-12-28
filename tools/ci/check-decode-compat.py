#!/usr/bin/env python3
"""Check that hashes made by an earlier release still decode to the same pixels.

Every case of the decode vectors at the tag BASELINE must still be in this tree,
with the same result. New cases may be added. The encoder may change, so its
vectors are not compared. The tag must be present: `git fetch --tags`.
"""

import json
import subprocess
import sys
from pathlib import Path

# The first release whose hashes must decode for ever. Move it to v0.8.0 when
# that exists, and then never again.
BASELINE = "v0.8.0-rc1"

ROOT = Path(__file__).resolve().parents[2]
VECTORS = "spec/test-vectors"
FILES = ["integration-decode.json", "integration-decode-capped.json"]


def main() -> int:
    failures = []
    count = 0
    for name in FILES:
        path = f"{VECTORS}/{name}"
        shown = subprocess.run(
            ["git", "show", f"{BASELINE}:{path}"], cwd=ROOT, capture_output=True, text=True
        )
        if shown.returncode != 0:
            print(f"can't read {path} at {BASELINE}: {shown.stderr.strip()}", file=sys.stderr)
            return 2
        now = {
            json.dumps(case["input"], sort_keys=True): case["expected"]
            for case in json.loads((ROOT / path).read_text())
        }
        for case in json.loads(shown.stdout):
            count += 1
            expected = now.get(json.dumps(case["input"], sort_keys=True))
            if expected is None:
                failures.append(f"{name}: {case['name']} was removed")
            elif expected != case["expected"]:
                failures.append(f"{name}: {case['name']} decodes differently")
    if count == 0:
        failures.append(f"no decode vectors at {BASELINE}")
    for failure in failures:
        print(failure, file=sys.stderr)
    if not failures:
        print(f"all {count} decode vectors of {BASELINE} are unchanged")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
