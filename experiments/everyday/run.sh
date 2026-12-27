#!/usr/bin/env bash
# Score the sealed half of the everyday pictures and apply the criteria.
# Downloads missing pictures. Takes about a minute after that.
set -euo pipefail
cd "$(dirname "$0")/../.."
cargo build --manifest-path rust/Cargo.toml --release --example encode_stdin
pnpm --prefix tools/comparison run build
node tools/comparison/dist/lqip/accept.js score sealed experiments/everyday/sealed.json
