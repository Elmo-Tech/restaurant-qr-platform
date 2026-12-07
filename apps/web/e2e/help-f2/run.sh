#!/usr/bin/env bash
# F2 Staff help assistant browser suite on the shared Kitchen K2 harness and its isolated Next server.
# Real Next.js Staff UI against the in-process stub API of the Menu suite (menu-m0/stub-api.cjs): no database, no real Backend.
#   K2_SHOT_DIR=<dir>   also write the review screenshots there (default: the run's screenshots/ folder)
# Extra args go to Playwright, e.g. `bash run.sh help.spec.cjs`.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
export K2_SUITE_DIR="$here"
exec bash "$here/../kitchen-k2/run.sh" "$@"
