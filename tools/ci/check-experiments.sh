#!/usr/bin/env bash
# Evaluate every experiment record and print its status and question. Pkl
# rejects a record with missing fields or a result whose digest does not match.
set -euo pipefail
cd "$(dirname "$0")/../.."

shopt -s nullglob
records=(experiments/*/Experiment.pkl)
if ((${#records[@]} == 0)); then
  echo "no experiment records found" >&2
  exit 1
fi

failed=0
for record in "${records[@]}"; do
  name=$(basename "$(dirname "$record")")
  # The whole record first: a single property would not check the others.
  if pkl eval "$record" >/dev/null; then
    # shellcheck disable=SC2016 # \(…) is Pkl interpolation, not shell
    echo "$name: $(pkl eval -x '"\(status) — \(question)"' "$record")"
  else
    failed=1
  fi
done
exit "$failed"
