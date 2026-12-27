#!/usr/bin/env python3
"""Fail if a hand-written file is too long to review.

    tools/ci/check-file-size.py            every tracked file
    tools/ci/check-file-size.py --staged   only files staged for commit

Limits: 1000 lines in all, 500 lines of code that isn't tests, and 500 lines of
Markdown. Lines are counted by hangshu (https://github.com/getkono/hangshu).
Exempt: JSON data, the changelog, and lock files and generated files, which
hangshu recognises.
"""

import json
import re
import subprocess
import sys

MAX_LINES = 1000
MAX_CODE = 500
MAX_MARKDOWN = 500

DATA = {"JSON"}
EXEMPT = {"CHANGELOG.md"}
# Source that hangshu does not recognise would otherwise pass uncounted.
SOURCE = re.compile(
    r"\.(rs|ts|js|mjs|kt|kts|java|swift|go|py|cs|c|h|sh|toml|ya?ml|pkl|md)$"
)


def tracked(staged: bool) -> list[str]:
    command = (
        ["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]
        if staged
        else ["git", "ls-files", "-z"]
    )
    out = subprocess.run(command, check=True, capture_output=True, text=True).stdout
    return [p for p in out.split("\0") if p and p not in EXEMPT]


def count(paths: list[str]) -> dict:
    result = subprocess.run(
        ["hangshu", "--files-from", "-", "-0", "--format", "json"],
        input="\0".join(paths),
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        sys.exit(f"hangshu failed: {result.stderr.strip()}")
    return json.loads(result.stdout)


def problems(file: dict) -> list[str]:
    if file["language"] in DATA or file["generated"]:
        return []
    found = []
    if file["language"] == "Markdown":
        if file["lines"] > MAX_MARKDOWN:
            found.append(f"{file['lines']} lines, limit {MAX_MARKDOWN}")
        return found
    if file["lines"] > MAX_LINES:
        found.append(f"{file['lines']} lines, limit {MAX_LINES}")
    code = file["code"] - file["tests"]["code"]
    if code > MAX_CODE:
        found.append(f"{code} lines of code, limit {MAX_CODE}")
    return found


def main() -> None:
    paths = tracked(staged="--staged" in sys.argv[1:])
    if not paths:
        return
    counted = count(paths)
    failures = [
        f"{f['path']}: {p}" for f in counted["files"] for p in problems(f)
    ]
    failures += [
        f"{s['path']}: not counted ({s['reason']})"
        for s in counted["skipped"]
        if SOURCE.search(s["path"]) and s["reason"] != "not a regular file"
    ]
    if failures:
        print("\n".join(failures), file=sys.stderr)
        sys.exit("Split these files. The limits are in tools/ci/check-file-size.py.")
    print(f"{len(counted['files'])} files are within the size limits.")


main()
