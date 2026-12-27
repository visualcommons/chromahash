#!/usr/bin/env bash
# Score the sealed half of the everyday pictures and apply the criteria, then
# compare tier 2 with other formats. Downloads missing pictures. Takes a few
# minutes after that.
set -euo pipefail
cd "$(dirname "$0")/../.."
cargo build --manifest-path rust/Cargo.toml --release --example encode_stdin
pnpm --prefix tools/comparison run build
lqip=tools/comparison/dist/lqip
here=experiments/everyday
for content in photo graphic; do
  node $lqip/score.js --split everyday-sealed --corpus $content --out $here/codecs-$content.json
done
node $lqip/judge.js $here/codecs-{photo,graphic}.json
node $lqip/accept.js score sealed $here/sealed.json
