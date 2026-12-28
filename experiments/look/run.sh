#!/usr/bin/env bash
# Count the committed answers again. Collecting new ones needs a person.
set -euo pipefail
cd "$(dirname "$0")"
python3 - <<'PY'
import json
from collections import Counter

for r in json.load(open("answers.json")):
    answers = r["answers"].values()
    print(f"round {r['round']}: {len(answers)} pictures")
    for pick, n in Counter(a["pick"] for a in answers).most_common():
        print(f"  {n:3} {pick}")
    if any("recognisable" in a for a in answers):
        print(f"  {sum(bool(a.get('recognisable')) for a in answers):3} with a recognisable subject")
PY
