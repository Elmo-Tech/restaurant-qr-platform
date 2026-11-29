#!/usr/bin/env bash
# Tables T2 browser suite on the Tables T1 / Kitchen K2 harness and its isolated Next server.
#   K2_SHOT_DIR=<dir>   also write the review screenshots there (default: the run's screenshots/ folder)
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
export K2_SUITE_DIR="$here"
exec bash "$here/../kitchen-k2/run.sh" "$@"
