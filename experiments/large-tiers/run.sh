#!/usr/bin/env bash
# Apply the criteria to the committed scores again.
#
# Tiers 3 and 4 no longer exist, so the scores can't be measured from here. To
# do that, run this script at the commit that added them:
#   git log --diff-filter=A --format=%H -- experiments/large-tiers/photo.json
set -euo pipefail
cd "$(dirname "$0")/../.."
node tools/comparison/dist/lqip/judge.js experiments/large-tiers/{photo,graphic}.json
