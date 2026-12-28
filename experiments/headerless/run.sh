#!/usr/bin/env bash
# Score the sealed half of the everyday pictures against WebP and JPEG without
# their headers, and apply the criteria. Downloads missing pictures. Takes a few
# minutes after that.
set -euo pipefail
cd "$(dirname "$0")/../.."
cargo build --manifest-path rust/Cargo.toml --release --example encode_stdin
pnpm --prefix tools/comparison run build
lqip=tools/comparison/dist/lqip
here=experiments/headerless
for content in photo graphic; do
  node $lqip/score.js --bare --split everyday-sealed --corpus $content --out $here/$content.json
done
node $lqip/judge.js $here/{photo,graphic}.json
