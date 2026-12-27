#!/usr/bin/env bash
# Score both sealed corpora, write photo.json and graphic.json beside this file,
# and print the comparison. JOBS sets how many processes share each corpus.
set -euo pipefail
cd "$(dirname "$0")/../.."

jobs=${JOBS:-2}
dist=tools/comparison/dist/lqip
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cargo build --manifest-path rust/Cargo.toml --release --features research-render --example encode_stdin

for corpus in photo graphic; do
  pids=()
  for ((i = 0; i < jobs; i++)); do
    node "$dist/score.js" --corpus "$corpus" --split sealed4 \
      --shard "$i/$jobs" --out "$work/$corpus-$i.json" &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid"; done
  node "$dist/merge.js" "experiments/large-tiers/$corpus.json" \
    "$work/$corpus"-*.json
done
node "$dist/judge.js" experiments/large-tiers/{photo,graphic}.json
