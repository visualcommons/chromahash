#!/usr/bin/env bash
# Fail if the core crate, as published by default, depends on anything. An
# optional feature may.
set -euo pipefail
cd "$(dirname "$0")/../.."

tree=$(cargo tree --manifest-path rust/Cargo.toml --edges normal,build --target all --prefix none)
if [[ $(wc -l <<<"$tree") -ne 1 ]]; then
  echo "the core crate must have no dependencies by default, but has:" >&2
  tail -n +2 <<<"$tree" >&2
  exit 1
fi
echo "the core crate has no dependencies by default"
