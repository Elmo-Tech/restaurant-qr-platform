#!/usr/bin/env bash
# Tables T4 browser suite on the shared Tables T1 / Kitchen K2 harness.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
export K2_SUITE_DIR="$here"
exec bash "$here/../kitchen-k2/run.sh" "$@"
