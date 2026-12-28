#!/usr/bin/env bash
# Score ThumbHash and BlurHash beside ChromaHash on every everyday picture.
# Downloads missing pictures.
set -euo pipefail
cd "$(dirname "$0")/../.."
cargo build --manifest-path rust/Cargo.toml --release --example encode_stdin
node tools/comparison/dist/lqip/rivals.js score experiments/rivals/scores.json
