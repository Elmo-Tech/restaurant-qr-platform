#!/usr/bin/env bash
# Runs the 6A-10 design-review capture on the shared Kitchen K2 harness (real Next.js Staff UI + the Menu M0 stub API).
#   Node 24 required. Screenshots + measurements go to K2_SHOT_DIR (default: ../screenshots).
#   K2_SKIP_BROWSER_INSTALL=1 skips the Chromium download when it is already cached.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
export K2_SUITE_DIR="$here"
export K2_SHOT_DIR="${K2_SHOT_DIR:-$here/../screenshots}"
exec bash "$here/../../../../../../apps/web/e2e/kitchen-k2/run.sh" "$@"
