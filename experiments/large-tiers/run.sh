#!/usr/bin/env bash
# Score both sealed corpora, write photo.json and graphic.json beside this file,
# and print the comparison. JOBS sets how many processes share each corpus. An
# interrupted run carries on from its last picture if JOBS is unchanged; a
# finished one clears its working files.
set -euo pipefail
cd "$(dirname "$0")/../.."

jobs=${JOBS:-2}
dist=tools/comparison/dist/lqip
work=tools/comparison/output/large-tiers-$jobs
mkdir -p "$work"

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
rm -r "$work"
node "$dist/judge.js" experiments/large-tiers/{photo,graphic}.json
